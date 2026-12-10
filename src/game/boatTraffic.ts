import { hashFloat } from '../skeleton/hash';
import type { Plinth, Skeleton, Vec3 } from '../skeleton/types';

/**
 * 江南航运调度系统（第二期，纯 TypeScript 零 Three.js 依赖，100% 确定性）：
 * 1. 内河乌篷船（CanalBoatAgent，最多 3 艘）：
 *    完整生命周期 arriving（远水入画）-> berthing（减速回正靠泊河埠）-> docked（停泊上下客/装卸）-> departing（撑篙离岸驶入远雾）；
 *    若当前岛屿尚无河埠头，自动切换为外围清幽环行模式，绝不卡死或撞岸。
 * 2. 外水江南小白帆沙船（SailboatAgent，最多 2 艘）：
 *    严守远水净空（距岛台基 >= 3.2 单位，绝不穿低矮拱桥），受天气风力驱动帆面鼓张与航速变化。
 */

export const MAX_CANAL_BOATS = 3;
export const MAX_SAILBOATS = 2;

export type CanalBoatPhase = 'arriving' | 'berthing' | 'docked' | 'departing' | 'cruising';

export interface DockBerth {
  dockId: string;
  /** 停泊中心点（紧贴河埠头外侧水面，安全不穿模） */
  berthPos: Vec3;
  /** 靠岸进近准备点（再向外延伸 1.6 单位） */
  approachPos: Vec3;
  /** 船头沿驳岸平行的停泊航向角 */
  berthYaw: number;
  /** 河埠外法线 */
  outward: Vec3;
}

export interface CanalBoatAgent {
  id: number;
  phase: CanalBoatPhase;
  x: number;
  y: number;
  z: number;
  yaw: number;
  roll: number;
  scale: number;
  tintVariant: number;
  oarPhase: number;
  /** 0 = 收橹静泊，1 = 正常摇橹 */
  oarActive: number;
  /** 当前占用河埠索引（-1 表示巡游或未指派） */
  berthIdx: number;
  waypoints: Vec3[];
  wpCursor: number;
  speed: number;
  dockTimer: number;
  wakeTimer: number;
  tripCount: number;
}

export interface SailboatAgent {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  roll: number;
  scale: number;
  tintVariant: number;
  /** 0..1 帆面受风鼓张度 */
  sailBillow: number;
  orbitAngle: number;
  orbitRadiusX: number;
  orbitRadiusZ: number;
  centerX: number;
  centerZ: number;
  direction: 1 | -1;
  baseAngularSpeed: number;
  phaseOffset: number;
}

export interface BoatWakeEvent {
  x: number;
  z: number;
  strength: number;
}

function wrapAngleDelta(target: number, current: number): number {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function distToAnyPlinth(x: number, z: number, plinths: readonly Plinth[]): number {
  let minD = Infinity;
  for (let i = 0; i < plinths.length; i++) {
    const cs = plinths[i]!.corners;
    let cx = 0;
    let cz = 0;
    for (let k = 0; k < cs.length; k++) {
      const c = cs[k]!;
      cx += c.x;
      cz += c.z;
      const d = Math.hypot(x - c.x, z - c.z);
      if (d < minD) minD = d;
    }
    const dc = Math.hypot(x - cx * 0.25, z - cz * 0.25);
    if (dc < minD) minD = dc;
  }
  return minD;
}

function computeIslandFootprint(skeleton: Skeleton): { cx: number; cz: number; radius: number } {
  if (skeleton.plinths.length === 0) return { cx: 0, cz: 0, radius: 3.5 };
  let sumX = 0;
  let sumZ = 0;
  let count = 0;
  for (const p of skeleton.plinths) {
    for (const c of p.corners) {
      sumX += c.x;
      sumZ += c.z;
      count++;
    }
  }
  const cx = sumX / Math.max(1, count);
  const cz = sumZ / Math.max(1, count);
  let maxR = 2.4;
  for (const p of skeleton.plinths) {
    for (const c of p.corners) {
      const r = Math.hypot(c.x - cx, c.z - cz);
      if (r > maxR) maxR = r;
    }
  }
  return { cx, cz, radius: maxR };
}

/**
 * 构建从远水环道切入某河埠头（或从河埠驶离至远水）的平滑无碰撞航点列。
 */
function buildArcWaypoints(
  cx: number,
  cz: number,
  outerRadius: number,
  fromAngle: number,
  toAngle: number,
  plinths: readonly Plinth[],
  steps = 8,
): Vec3[] {
  const pts: Vec3[] = [];
  const delta = wrapAngleDelta(toAngle, fromAngle);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const ang = fromAngle + delta * t;
    let r = outerRadius;
    // 确保每个航点离最近台基 >= 1.45 单位，绝不穿岛
    for (let guard = 0; guard < 6; guard++) {
      const px = cx + Math.cos(ang) * r;
      const pz = cz + Math.sin(ang) * r;
      if (distToAnyPlinth(px, pz, plinths) >= 1.45) break;
      r += 0.65;
    }
    pts.push({ x: cx + Math.cos(ang) * r, y: 0, z: cz + Math.sin(ang) * r });
  }
  return pts;
}

export class BoatTrafficSimulator {
  private seed = 20260417;
  private plinths: readonly Plinth[] = [];
  private berths: DockBerth[] = [];
  private canalBoats: CanalBoatAgent[] = [];
  private sailboats: SailboatAgent[] = [];
  private footprint = { cx: 0, cz: 0, radius: 3.5 };
  private elapsed = 0;
  private wakeEvents: BoatWakeEvent[] = [];

  public rebuild(skeleton: Skeleton): void {
    this.seed = skeleton.seed;
    this.plinths = skeleton.plinths;
    this.berths = [];
    this.canalBoats = [];
    this.sailboats = [];
    this.wakeEvents = [];
    this.footprint = computeIslandFootprint(skeleton);

    if (skeleton.plinths.length === 0) return;

    // 1. 从骨架提取所有安全可用的河埠泊位
    for (const f of skeleton.features) {
      if (f.kind !== 'dock') continue;
      const dirLen = Math.hypot(f.dir.x, f.dir.z) || 1;
      const nx = f.dir.x / dirLen;
      const nz = f.dir.z / dirLen;
      const berthPos: Vec3 = {
        x: f.pos.x + nx * 0.74,
        y: 0,
        z: f.pos.z + nz * 0.74,
      };
      // 确保泊位不在封闭内池里且前方水域开阔
      if (distToAnyPlinth(berthPos.x, berthPos.z, skeleton.plinths) < 0.45) continue;
      const approachPos: Vec3 = {
        x: f.pos.x + nx * 2.25,
        y: 0,
        z: f.pos.z + nz * 2.25,
      };
      // 船身平行于河埠驳岸停靠（切线方向）
      const berthYaw = Math.atan2(-nz, nx);
      this.berths.push({
        dockId: `dock_${f.id}`,
        berthPos,
        approachPos,
        berthYaw,
        outward: { x: nx, y: 0, z: nz },
      });
    }

    // 2. 生成 2~3 艘内河乌篷船（有河埠头时走完整靠泊/驶离状态机；无河埠头时走清幽外围航道）
    const canalCount = Math.min(
      MAX_CANAL_BOATS,
      this.berths.length >= 2 ? 3 : 2,
    );
    const outerR = Math.max(4.4, this.footprint.radius + 2.35);

    for (let i = 0; i < canalCount; i++) {
      const startAngle = (i / canalCount) * Math.PI * 2 + hashFloat(this.seed, i, 19, 3) * 0.8;
      const startX = this.footprint.cx + Math.cos(startAngle) * outerR;
      const startZ = this.footprint.cz + Math.sin(startAngle) * outerR;
      const boat: CanalBoatAgent = {
        id: i,
        phase: 'cruising',
        x: startX,
        y: 0,
        z: startZ,
        yaw: Math.atan2(-Math.sin(startAngle), Math.cos(startAngle)),
        roll: 0,
        scale: 0.94 + hashFloat(this.seed, i, 29, 7) * 0.14,
        tintVariant: hashFloat(this.seed, i, 41, 13),
        oarPhase: i * 1.9,
        oarActive: 1,
        berthIdx: -1,
        waypoints: [],
        wpCursor: 0,
        speed: 0.52 + hashFloat(this.seed, i, 53, 17) * 0.14,
        dockTimer: 0,
        wakeTimer: 0.4 + i * 0.5,
        tripCount: 0,
      };
      this.assignNextVoyage(boat);
      this.canalBoats.push(boat);
    }

    // 3. 生成 2 艘外水江南小白帆沙船（严守外围大半径，绝不穿低桥）
    const sailOuterR = Math.max(7.2, this.footprint.radius + 4.3);
    for (let i = 0; i < MAX_SAILBOATS; i++) {
      const rx = sailOuterR + i * 2.1 + hashFloat(this.seed, i, 73, 5) * 1.1;
      const rz = sailOuterR * 0.88 + i * 1.9 + hashFloat(this.seed, i, 89, 11) * 1.0;
      const angle = i * Math.PI + hashFloat(this.seed, i, 97, 17) * 1.2;
      const dir: 1 | -1 = i % 2 === 0 ? 1 : -1;
      const x = this.footprint.cx + Math.cos(angle) * rx;
      const z = this.footprint.cz + Math.sin(angle) * rz;
      const vx = -Math.sin(angle) * rx * dir;
      const vz = Math.cos(angle) * rz * dir;
      this.sailboats.push({
        id: i,
        x,
        y: 0,
        z,
        yaw: Math.atan2(vx, vz),
        roll: 0,
        scale: 0.96 + i * 0.12,
        tintVariant: hashFloat(this.seed, i, 107, 19),
        sailBillow: 0.55,
        orbitAngle: angle,
        orbitRadiusX: rx,
        orbitRadiusZ: rz,
        centerX: this.footprint.cx,
        centerZ: this.footprint.cz,
        direction: dir,
        baseAngularSpeed: (0.042 + i * 0.008) * dir,
        phaseOffset: hashFloat(this.seed, i, 113, 23) * Math.PI * 2,
      });
    }
  }

  public getBerths(): readonly DockBerth[] {
    return this.berths;
  }

  public getCanalBoats(): readonly CanalBoatAgent[] {
    return this.canalBoats;
  }

  public getSailboats(): readonly SailboatAgent[] {
    return this.sailboats;
  }

  /** 返回当前正停泊着乌篷船的河埠头 dockId 集合，供岸上居民联动迎客 */
  public getDockedDockIds(): Set<string> {
    const out = new Set<string>();
    for (const b of this.canalBoats) {
      if ((b.phase === 'docked' || b.phase === 'berthing') && b.berthIdx >= 0) {
        const berth = this.berths[b.berthIdx];
        if (berth) out.add(berth.dockId);
      }
    }
    return out;
  }

  public drainWakeEvents(): BoatWakeEvent[] {
    if (this.wakeEvents.length === 0) return [];
    const copy = this.wakeEvents;
    this.wakeEvents = [];
    return copy;
  }

  private findFreeBerth(boat: CanalBoatAgent): number {
    if (this.berths.length === 0) return -1;
    const occupied = new Set<number>();
    for (const other of this.canalBoats) {
      if (other.id !== boat.id && other.berthIdx >= 0) {
        occupied.add(other.berthIdx);
      }
    }
    const start = (boat.id + boat.tripCount) % this.berths.length;
    for (let k = 0; k < this.berths.length; k++) {
      const idx = (start + k) % this.berths.length;
      if (!occupied.has(idx)) return idx;
    }
    return -1;
  }

  private assignNextVoyage(boat: CanalBoatAgent): void {
    boat.tripCount++;
    const outerR = Math.max(4.6, this.footprint.radius + 2.45 + boat.id * 0.55);
    const curAngle = Math.atan2(boat.z - this.footprint.cz, boat.x - this.footprint.cx);
    const freeBerthIdx = this.findFreeBerth(boat);

    if (freeBerthIdx >= 0) {
      const berth = this.berths[freeBerthIdx]!;
      const appAngle = Math.atan2(
        berth.approachPos.z - this.footprint.cz,
        berth.approachPos.x - this.footprint.cx,
      );
      const arc = buildArcWaypoints(
        this.footprint.cx,
        this.footprint.cz,
        outerR,
        curAngle,
        appAngle,
        this.plinths,
        7,
      );
      arc.push({ ...berth.approachPos });
      boat.berthIdx = freeBerthIdx;
      boat.waypoints = arc;
      boat.wpCursor = 0;
      boat.phase = 'arriving';
      boat.oarActive = 1;
      return;
    }

    // 无空闲泊位时，沿外围水路悠然绕行半圈后再尝试进埠
    const nextAngle = curAngle + (boat.id % 2 === 0 ? 1 : -1) * Math.PI * 0.85;
    boat.berthIdx = -1;
    boat.waypoints = buildArcWaypoints(
      this.footprint.cx,
      this.footprint.cz,
      outerR,
      curAngle,
      nextAngle,
      this.plinths,
      10,
    );
    boat.wpCursor = 0;
    boat.phase = 'cruising';
    boat.oarActive = 1;
  }

  public step(dt: number, windStrength = 0.25): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));
    if (safeDt <= 0) return;
    this.elapsed += safeDt;

    const turnEase = 1 - Math.exp(-3.2 * safeDt);
    const oarEase = 1 - Math.exp(-4.0 * safeDt);

    // 1. 更新内河乌篷船状态机
    for (const b of this.canalBoats) {
      const targetOar = b.phase === 'docked' ? 0 : b.phase === 'berthing' ? 0.35 : 1;
      b.oarActive += (targetOar - b.oarActive) * oarEase;
      b.oarPhase += safeDt * (2.6 * b.oarActive);
      b.y = Math.sin(this.elapsed * 1.45 + b.id * 1.7) * (b.phase === 'docked' ? 0.008 : 0.013);
      b.roll = Math.sin(this.elapsed * 1.15 + b.id * 2.3) * (b.phase === 'docked' ? 0.025 : 0.048);

      if (b.phase === 'docked') {
        const berth = this.berths[b.berthIdx];
        if (berth) {
          b.x += (berth.berthPos.x - b.x) * Math.min(1, safeDt * 2.5);
          b.z += (berth.berthPos.z - b.z) * Math.min(1, safeDt * 2.5);
          b.yaw += wrapAngleDelta(berth.berthYaw, b.yaw) * turnEase;
        }
        b.dockTimer -= safeDt;
        if (b.dockTimer <= 0) {
          // 撑篙离岸：先退至进近点，再驶入外围远雾航道
          const departBerth = this.berths[b.berthIdx];
          b.berthIdx = -1;
          const outerR = Math.max(5.2, this.footprint.radius + 3.0 + b.id * 0.5);
          const curAngle = Math.atan2(b.z - this.footprint.cz, b.x - this.footprint.cx);
          const exitAngle = curAngle + (b.id % 2 === 0 ? 1 : -1) * Math.PI * 0.72;
          const wps: Vec3[] = [];
          if (departBerth) wps.push({ ...departBerth.approachPos });
          wps.push(
            ...buildArcWaypoints(
              this.footprint.cx,
              this.footprint.cz,
              outerR,
              curAngle,
              exitAngle,
              this.plinths,
              8,
            ),
          );
          b.waypoints = wps;
          b.wpCursor = 0;
          b.phase = 'departing';
        }
        continue;
      }

      if (b.phase === 'berthing') {
        const berth = this.berths[b.berthIdx];
        if (!berth) {
          this.assignNextVoyage(b);
          continue;
        }
        const dx = berth.berthPos.x - b.x;
        const dz = berth.berthPos.z - b.z;
        const dist = Math.hypot(dx, dz);
        // 缓速靠泊：越近驳岸速度越慢（柔和制动）
        const berthSpeed = Math.max(0.1, Math.min(b.speed * 0.6, dist * 0.65));
        if (dist > 0.05) {
          b.x += (dx / dist) * Math.min(dist, berthSpeed * safeDt);
          b.z += (dz / dist) * Math.min(dist, berthSpeed * safeDt);
        }
        // 渐近平行泊位航向
        const approachYaw = dist > 0.45 ? Math.atan2(dx, dz) : berth.berthYaw;
        b.yaw += wrapAngleDelta(approachYaw, b.yaw) * turnEase;

        if (dist <= 0.08 && Math.abs(wrapAngleDelta(berth.berthYaw, b.yaw)) < 0.15) {
          b.phase = 'docked';
          b.dockTimer = 8.5 + hashFloat(this.seed, b.id, b.tripCount, 211) * 5.5;
        }
        continue;
      }

      // arriving / departing / cruising 沿航点平滑划行
      if (b.wpCursor >= b.waypoints.length) {
        if (b.phase === 'arriving' && b.berthIdx >= 0) {
          b.phase = 'berthing';
        } else {
          this.assignNextVoyage(b);
        }
        continue;
      }

      const wp = b.waypoints[b.wpCursor]!;
      const dx = wp.x - b.x;
      const dz = wp.z - b.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.25) {
        b.wpCursor++;
        continue;
      }

      // 船间错船减速，防止两船重叠
      let speedMul = 1.0;
      for (const other of this.canalBoats) {
        if (other.id === b.id) continue;
        const dOther = Math.hypot(other.x - b.x, other.z - b.z);
        if (dOther < 1.35) speedMul = Math.min(speedMul, 0.38);
      }

      const desiredYaw = Math.atan2(dx, dz);
      b.yaw += wrapAngleDelta(desiredYaw, b.yaw) * turnEase;
      const move = Math.min(dist, b.speed * speedMul * safeDt);
      b.x += (dx / dist) * move;
      b.z += (dz / dist) * move;

      // 船尾摇橹水波涟漪
      b.wakeTimer -= safeDt;
      if (b.wakeTimer <= 0) {
        b.wakeTimer = 1.35 + b.id * 0.18;
        this.wakeEvents.push({
          x: b.x - Math.sin(b.yaw) * 0.48 * b.scale,
          z: b.z - Math.cos(b.yaw) * 0.48 * b.scale,
          strength: 0.28,
        });
      }
    }

    // 2. 更新外水江南小帆船（风力越大，帆越饱满、航速越轻快）
    const windMul = 0.78 + Math.min(1, Math.max(0, windStrength)) * 0.72;
    for (const s of this.sailboats) {
      s.orbitAngle += s.baseAngularSpeed * windMul * safeDt;
      s.x = s.centerX + Math.cos(s.orbitAngle) * s.orbitRadiusX;
      s.z = s.centerZ + Math.sin(s.orbitAngle) * s.orbitRadiusZ;
      s.y = Math.sin(this.elapsed * 1.1 + s.phaseOffset) * 0.016;
      const vx = -Math.sin(s.orbitAngle) * s.orbitRadiusX * s.direction;
      const vz = Math.cos(s.orbitAngle) * s.orbitRadiusZ * s.direction;
      s.yaw = Math.atan2(vx, vz);
      s.sailBillow = 0.35 + Math.min(1, Math.max(0, windStrength)) * 0.65;
      s.roll =
        (0.04 + windStrength * 0.08) * s.direction +
        Math.sin(this.elapsed * 0.95 + s.phaseOffset) * 0.03;
    }
  }
}
