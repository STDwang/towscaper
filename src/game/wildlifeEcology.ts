import { PLINTH_HEIGHT } from '../skeleton/constants';
import { hashFloat } from '../skeleton/hash';
import type { Plinth, Skeleton, Vec3 } from '../skeleton/types';
import type { WildlifePerch } from '../skeleton/wildlife';

/**
 * 江南飞鸟物理起降缓冲 + 拓展水乡动物生态（第三期 + 飞鸟起落物理修复，纯 TypeScript 零 Three.js 依赖）：
 * 1. 飞鸟物理起降缓冲控制器（BirdFlightState / stepBirdFlight）：
 *    - 按实际三维弧长换算耗时（麻雀 1.55 u/s、白鹭 1.25 u/s），彻底杜绝“瞬移/火箭速度”；
 *    - 起飞三段式：微蹲蓄力+展翼 -> 高频强振翅爬升 -> 平滑切入盘旋轨道；
 *    - 降落三段式：宽翼滑翔降高 -> 抬头拉起气动减速缓冲（flare，四次缓出速度趋零）+ 高频制动振翅 + 放脚探爪 -> 轻触屋脊后优雅收翼。
 * 2. 新增 4 类江南水乡小生灵：
 *    - 游水白鸭/鸳鸯小群（MAX_DUCKS = 5）：近岸浅水编队游弋、偶尔扎水觅食激起细漪、遇船或新落块主动游让；
 *    - 青石巷花猫（MAX_ALLEY_CATS = 2）：沿空台基慢走、偶停伏卧打盹、遇行人轻步避让；
 *    - 池中/桥下锦鲤（MAX_KOI = 6）：仅出现在围合水池（pond）或石拱桥阴影水面下缓缓绕圈游弋；
 *    - 细雨低飞雨燕（MAX_SWALLOWS = 3）：仅在细雨/烟雨天贴近水面轻盈掠飞。
 */

export const MAX_DUCKS = 5;
export const MAX_ALLEY_CATS = 2;
export const MAX_KOI = 6;
export const MAX_SWALLOWS = 3;

export interface BirdFlightSample {
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
  roll: number;
  /** 传入着色器的振翅角 */
  flapAngle: number;
  /** 0 = 贴身折翼，1 = 全幅展翼（着陆脚触瓦后才平滑收翼） */
  wingSpread: number;
  /** 0 = 双腿伸直准备落地，1 = 飞行时向后收腿（白鹭专用） */
  legTuck: number;
}

export interface BirdFlightMotion {
  species: 'sparrow' | 'egret';
  state: 'flying' | 'landing' | 'perched' | 'takeoff';
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
  roll: number;
  stateTime: number;
  stateDuration: number;
  phase: number;
  index: number;
  /** 盘旋角速度（弧度/秒，按巡航速度自动缩放） */
  orbitSpeed: number;
  orbitAngle: number;
  radiusX: number;
  radiusZ: number;
  baseY: number;
  flapPhase: number;
  wingSpread: number;
  legTuck: number;
  perch: WildlifePerch | null;
  p0: Vec3;
  p1: Vec3;
  p2: Vec3;
  p3: Vec3;
  startYaw: number;
  targetYaw: number;
}

export interface IslandBoundsLike {
  centerX: number;
  centerZ: number;
  radiusXZ: number;
  maxY: number;
}

function wrapAngleDelta(target: number, current: number): number {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function evalCubic(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, t: number): { pos: Vec3; vel: Vec3 } {
  const u = 1 - t;
  const pos: Vec3 = {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
    z: u * u * u * p0.z + 3 * u * u * t * p1.z + 3 * u * t * t * p2.z + t * t * t * p3.z,
  };
  const vel: Vec3 = {
    x: 3 * u * u * (p1.x - p0.x) + 6 * u * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x),
    y: 3 * u * u * (p1.y - p0.y) + 6 * u * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y),
    z: 3 * u * u * (p1.z - p0.z) + 6 * u * t * (p2.z - p1.z) + 3 * t * t * (p3.z - p2.z),
  };
  return { pos, vel };
}

export function computeBirdOrbitPose(
  bird: BirdFlightMotion,
  bounds: IslandBoundsLike,
  angle: number,
): { pos: Vec3; vel: Vec3 } {
  const isEgret = bird.species === 'egret';
  const radius = bounds.radiusXZ;
  bird.radiusX = Math.max(isEgret ? 3.4 : 2.6, radius * (isEgret ? 1.02 : 0.84)) + bird.index * 0.28;
  bird.radiusZ = Math.max(isEgret ? 3.1 : 2.4, radius * (isEgret ? 0.96 : 0.78)) + bird.index * 0.24;
  bird.baseY =
    Math.max(isEgret ? 3.6 : 3.0, Math.min(bounds.maxY + (isEgret ? 1.35 : 0.92), 6.4)) +
    (bird.index % 2) * 0.24;

  // 按合理自然巡航线速度反算角速度（绝不高速狂转）
  const avgR = (bird.radiusX + bird.radiusZ) * 0.5;
  const cruiseSpeed = isEgret ? 1.22 : 1.52;
  bird.orbitSpeed = cruiseSpeed / Math.max(2.2, avgR);

  const pos: Vec3 = {
    x: bounds.centerX + Math.cos(angle) * bird.radiusX + Math.sin(angle * 1.5 + bird.phase) * 0.14,
    y: bird.baseY + Math.sin(angle * 2.0 + bird.phase) * (isEgret ? 0.22 : 0.14),
    z: bounds.centerZ + Math.sin(angle) * bird.radiusZ + Math.cos(angle * 1.3 + bird.phase) * 0.12,
  };
  const vel: Vec3 = {
    x: -Math.sin(angle) * bird.radiusX * bird.orbitSpeed,
    y: Math.cos(angle * 2.0 + bird.phase) * (isEgret ? 0.22 : 0.14) * 2.0 * bird.orbitSpeed,
    z: Math.cos(angle) * bird.radiusZ * bird.orbitSpeed,
  };
  return { pos, vel };
}

/**
 * 启动柔和减速缓冲降落：按真实距离换算耗时（1.6~3.6 秒），先高空滑翔、末段拉起抬头减速放爪落瓦。
 */
export function startSmoothBirdLanding(
  bird: BirdFlightMotion,
  perch: WildlifePerch,
  bounds: IslandBoundsLike,
): void {
  const isEgret = bird.species === 'egret';
  bird.state = 'landing';
  bird.stateTime = 0;
  bird.perch = perch;
  bird.p0 = { x: bird.x, y: bird.y, z: bird.z };
  bird.p3 = { x: perch.pos.x, y: perch.supportY, z: perch.pos.z };
  bird.startYaw = bird.yaw;
  bird.targetYaw = perch.heading;

  const dx = bird.p3.x - bird.p0.x;
  const dy = bird.p3.y - bird.p0.y;
  const dz = bird.p3.z - bird.p0.z;
  const dist = Math.hypot(dx, dy, dz);
  const approachSpeed = isEgret ? 1.15 : 1.45;
  bird.stateDuration = Math.max(isEgret ? 1.85 : 1.45, Math.min(3.6, dist / approachSpeed + 0.55));

  const orbit = computeBirdOrbitPose(bird, bounds, bird.orbitAngle);
  const vLen = Math.hypot(orbit.vel.x, orbit.vel.z) || 1;
  const vx = orbit.vel.x / vLen;
  const vz = orbit.vel.z / vLen;
  const horizDist = Math.hypot(dx, dz) || 1;
  const toX = dx / horizDist;
  const toZ = dz / horizDist;

  // 控制点 A：沿当前飞行切线平缓滑出并小幅保持高度
  bird.p1 = {
    x: bird.p0.x + vx * Math.min(1.6, dist * 0.34),
    y: bird.p0.y + 0.18,
    z: bird.p0.z + vz * Math.min(1.6, dist * 0.34),
  };
  // 控制点 B：落在栖木前上方 0.55~0.85m 处，形成柔和下飘与末段气动拉起减速走廊
  bird.p2 = {
    x: bird.p3.x - toX * Math.min(0.85, horizDist * 0.25),
    y: bird.p3.y + (isEgret ? 0.72 : 0.48),
    z: bird.p3.z - toZ * Math.min(0.85, horizDist * 0.25),
  };
}

/**
 * 启动三段式自然起飞：先微蹲跃起同步展翼，再高频强振翅加速爬升，最终无接缝融入盘旋轨道。
 */
export function startSmoothBirdTakeoff(
  bird: BirdFlightMotion,
  bounds: IslandBoundsLike,
  startled: boolean,
): void {
  const isEgret = bird.species === 'egret';
  bird.state = 'takeoff';
  bird.stateTime = 0;
  bird.p0 = { x: bird.x, y: bird.y, z: bird.z };
  bird.startYaw = bird.perch?.heading ?? bird.yaw;

  // 预估起飞到达轨道时的未来轨道角，确保衔接零跳变
  const approxDuration = startled ? (isEgret ? 1.55 : 1.25) : isEgret ? 2.15 : 1.65;
  const futureAngle = bird.orbitAngle + bird.orbitSpeed * approxDuration;
  const orbit = computeBirdOrbitPose(bird, bounds, futureAngle);
  bird.p3 = { x: orbit.pos.x, y: orbit.pos.y, z: orbit.pos.z };
  bird.targetYaw = Math.atan2(orbit.vel.x, orbit.vel.z);

  const dist = Math.hypot(bird.p3.x - bird.p0.x, bird.p3.y - bird.p0.y, bird.p3.z - bird.p0.z);
  const climbSpeed = startled ? (isEgret ? 1.75 : 2.1) : isEgret ? 1.25 : 1.55;
  bird.stateDuration = Math.max(startled ? 1.15 : 1.45, Math.min(3.2, dist / climbSpeed + 0.45));

  const hx = Math.sin(bird.startYaw);
  const hz = Math.cos(bird.startYaw);
  const vLen = Math.hypot(orbit.vel.x, orbit.vel.z) || 1;
  const vx = orbit.vel.x / vLen;
  const vz = orbit.vel.z / vLen;

  // 控制点 A：沿面朝方向微向前上方蹬跳离瓦
  bird.p1 = {
    x: bird.p0.x + hx * 0.55,
    y: bird.p0.y + (startled ? 0.95 : 0.68),
    z: bird.p0.z + hz * 0.55,
  };
  // 控制点 B：顺着目标轨道切线平滑接入
  bird.p2 = {
    x: bird.p3.x - vx * Math.min(1.4, dist * 0.32),
    y: bird.p3.y - 0.12,
    z: bird.p3.z - vz * Math.min(1.4, dist * 0.32),
  };
  bird.perch = null;
}

/**
 * 步进单只飞鸟的物理运动与姿态，返回用于 InstancedMesh 的完整采样。
 */
export function stepBirdFlight(
  bird: BirdFlightMotion,
  dt: number,
  elapsedTime: number,
  bounds: IslandBoundsLike,
): { sample: BirdFlightSample; reachedEnd: boolean } {
  const safeDt = Math.min(0.08, Math.max(0, dt));
  const isEgret = bird.species === 'egret';
  bird.stateTime += safeDt;
  bird.orbitAngle += bird.orbitSpeed * safeDt;

  let reachedEnd = false;
  let flapFreq = isEgret ? 4.4 : 11.2;
  let flapAmp = isEgret ? 0.54 : 0.72;
  let flapBias = isEgret ? 0.08 : 0.12;

  if (bird.state === 'flying') {
    const orbit = computeBirdOrbitPose(bird, bounds, bird.orbitAngle);
    bird.x = orbit.pos.x;
    bird.y = orbit.pos.y;
    bird.z = orbit.pos.z;
    const targetYaw = Math.atan2(orbit.vel.x, orbit.vel.z);
    bird.yaw += wrapAngleDelta(targetYaw, bird.yaw) * Math.min(1, safeDt * 6.0);
    bird.pitch = -Math.atan2(orbit.vel.y, Math.hypot(orbit.vel.x, orbit.vel.z) + 0.01) * 0.65;
    bird.roll = Math.sin(bird.orbitAngle + bird.phase) * (isEgret ? 0.11 : 0.14);
    // 白鹭盘旋时有自然的「振翅几下 + 展翼滑翔」交替节奏
    const glideCycle = Math.sin(elapsedTime * (isEgret ? 0.65 : 1.15) + bird.phase);
    if (isEgret && glideCycle > 0.35) {
      flapAmp *= 0.18;
      flapBias = 0.06;
    }
    bird.wingSpread = Math.min(1, bird.wingSpread + safeDt * 4.5);
    bird.legTuck = Math.min(1, bird.legTuck + safeDt * 4.0);
    bird.flapPhase += safeDt * flapFreq;
    if (bird.stateTime >= bird.stateDuration) reachedEnd = true;
  } else if (bird.state === 'landing') {
    const t = Math.min(1, bird.stateTime / Math.max(0.25, bird.stateDuration));
    // 四次缓出（easeOutQuart）：前半程平滑下降，末段速度优雅归零（明显减速缓冲！）
    const easeOut = 1 - Math.pow(1 - t, 3.4);
    const { pos, vel } = evalCubic(bird.p0, bird.p1, bird.p2, bird.p3, easeOut);
    bird.x = pos.x;
    bird.y = pos.y;
    bird.z = pos.z;

    const velYaw = Math.atan2(vel.x, vel.z);
    const blendedYaw = t > 0.72 ? bird.targetYaw : velYaw;
    bird.yaw += wrapAngleDelta(blendedYaw, bird.yaw) * Math.min(1, safeDt * 6.5);

    // 降落三段姿态：0..0.52 滑翔俯冲微倾 -> 0.52..0.90 抬头气动减速拉起（flare）+ 高频制动拍翅 + 伸腿 -> 0.90..1.00 触瓦收翼
    if (t < 0.52) {
      const glidePitch = -Math.atan2(vel.y, Math.hypot(vel.x, vel.z) + 0.15) * 0.55;
      bird.pitch += (glidePitch - bird.pitch) * Math.min(1, safeDt * 6.0);
      bird.roll = Math.sin(t * Math.PI) * 0.1;
      flapAmp *= 0.45;
      flapFreq *= 0.85;
      bird.wingSpread = 1.0;
      bird.legTuck = 1.0 - (t / 0.52) * 0.35;
    } else if (t < 0.9) {
      const flareT = (t - 0.52) / 0.38;
      // 抬头拉起制动（在 Three.js 本地 +Z 朝前时，负 X 旋转使鸟头向上仰起）
      const flarePitch = -Math.sin(flareT * Math.PI) * (isEgret ? 0.42 : 0.34);
      bird.pitch += (flarePitch - bird.pitch) * Math.min(1, safeDt * 9.0);
      bird.roll *= Math.max(0, 1 - safeDt * 6.0);
      // 末段高频制动振翅！
      flapFreq *= 1.65;
      flapAmp *= 1.18;
      bird.wingSpread = 1.0;
      // 伸腿探爪准备落瓦
      bird.legTuck = Math.max(0, 0.65 * (1 - flareT));
    } else {
      const settleT = (t - 0.9) / 0.1;
      // 触瓦微弹后优雅收拢双翼
      bird.y = bird.p3.y + Math.sin(settleT * Math.PI) * 0.012;
      bird.pitch *= Math.max(0, 1 - safeDt * 12.0);
      bird.roll = 0;
      bird.wingSpread = Math.max(0, 1 - settleT);
      bird.legTuck = 0;
      flapAmp *= 1 - settleT;
    }

    bird.flapPhase += safeDt * flapFreq;
    if (t >= 1) {
      bird.state = 'perched';
      bird.stateTime = 0;
      bird.x = bird.p3.x;
      bird.y = bird.p3.y;
      bird.z = bird.p3.z;
      bird.pitch = 0;
      bird.roll = 0;
      bird.yaw = bird.targetYaw;
      bird.wingSpread = 0;
      bird.legTuck = 0;
      reachedEnd = true;
    }
  } else if (bird.state === 'takeoff') {
    const t = Math.min(1, bird.stateTime / Math.max(0.25, bird.stateDuration));
    if (t < 0.16) {
      // 0..0.16：微蹲蓄力 -> 蹬瓦轻跃，同时快速展翼至满幅
      const hopT = t / 0.16;
      bird.x = bird.p0.x;
      bird.y = bird.p0.y - Math.sin(hopT * Math.PI * 0.5) * 0.014 + hopT * hopT * 0.06;
      bird.z = bird.p0.z;
      bird.pitch = -0.22 * hopT;
      bird.roll = 0;
      bird.wingSpread = Math.min(1, hopT * 1.25);
      bird.legTuck = hopT * 0.35;
      flapFreq *= 1.85;
      flapAmp *= 1.2;
    } else {
      const climbT = (t - 0.16) / 0.84;
      // 先缓加速离地再柔和汇入巡航速度
      const eased = climbT < 0.5 ? 2 * climbT * climbT : 1 - Math.pow(-2 * climbT + 2, 2) / 2;
      const { pos, vel } = evalCubic(bird.p0, bird.p1, bird.p2, bird.p3, eased);
      bird.x = pos.x;
      bird.y = pos.y;
      bird.z = pos.z;
      const velYaw = Math.atan2(vel.x, vel.z);
      bird.yaw += wrapAngleDelta(velYaw, bird.yaw) * Math.min(1, safeDt * 7.5);
      const climbPitch = -Math.atan2(vel.y, Math.hypot(vel.x, vel.z) + 0.1) * 0.72;
      bird.pitch += (climbPitch - bird.pitch) * Math.min(1, safeDt * 8.0);
      bird.roll = Math.sin(climbT * Math.PI) * 0.1;
      bird.wingSpread = 1.0;
      bird.legTuck = Math.min(1, 0.35 + climbT * 0.9);
      flapFreq *= 1.55 - climbT * 0.45;
      flapAmp *= 1.15 - climbT * 0.15;
    }

    bird.flapPhase += safeDt * flapFreq;
    if (t >= 1) {
      bird.state = 'flying';
      bird.stateTime = 0;
      bird.wingSpread = 1;
      bird.legTuck = 1;
      reachedEnd = true;
    }
  } else if (bird.state === 'perched' && bird.perch) {
    bird.x = bird.perch.pos.x;
    bird.y = bird.perch.supportY;
    bird.z = bird.perch.pos.z;
    bird.pitch =
      Math.sin(elapsedTime * (isEgret ? 1.1 : 2.2) + bird.phase) * (isEgret ? 0.02 : 0.032);
    bird.yaw =
      bird.perch.heading + Math.sin(elapsedTime * 0.72 + bird.phase) * (isEgret ? 0.1 : 0.15);
    bird.roll = 0;
    bird.wingSpread = 0;
    bird.legTuck = 0;
    if (bird.stateTime >= bird.stateDuration) reachedEnd = true;
  }

  const flapAngle =
    bird.wingSpread < 0.02
      ? isEgret
        ? 1.15
        : 1.02
      : Math.sin(bird.flapPhase) * flapAmp + flapBias;

  return {
    sample: {
      x: bird.x,
      y: bird.y,
      z: bird.z,
      pitch: bird.pitch,
      yaw: bird.yaw,
      roll: bird.roll,
      flapAngle,
      wingSpread: bird.wingSpread,
      legTuck: bird.legTuck,
    },
    reachedEnd,
  };
}

// ============================================================================
// 第三期：游水白鸭/鸳鸯群、巷口花猫、池/桥下锦鲤、细雨雨燕
// ============================================================================

export interface DuckAgent {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  /** 0..1 染色变体（白鸭 / 鸳鸯） */
  tintVariant: number;
  swimPhase: number;
  /** 0..1 扎水觅食低头程度 */
  dipWeight: number;
  dipTimer: number;
  centerX: number;
  centerZ: number;
  orbitAngle: number;
  orbitRadius: number;
  orbitSpeed: number;
  /** 被船或落块惊吓后向外侧临时游让的距离 */
  fleeOffset: number;
  rippleTimer: number;
}

export interface AlleyCatAgent {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  tintVariant: number;
  state: 'walking' | 'sitting';
  stateTimer: number;
  stridePhase: number;
  walkWeight: number;
  tailPhase: number;
  waypoints: Vec3[];
  wpIdx: number;
}

export interface KoiAgent {
  id: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  tintVariant: number;
  swimPhase: number;
  anchorX: number;
  anchorZ: number;
  radius: number;
  angle: number;
  angularSpeed: number;
}

export interface SwallowAgent {
  id: number;
  x: number;
  y: number;
  z: number;
  pitch: number;
  yaw: number;
  roll: number;
  scale: number;
  flapPhase: number;
  angle: number;
  radiusX: number;
  radiusZ: number;
  speed: number;
  height: number;
  phase: number;
  visible: boolean;
}

export interface EcologyRippleEvent {
  x: number;
  z: number;
  strength: number;
}

function plinthCenter(p: Plinth): Vec3 {
  const cs = p.corners;
  return {
    x: (cs[0]!.x + cs[1]!.x + cs[2]!.x + cs[3]!.x) * 0.25,
    y: p.height,
    z: (cs[0]!.z + cs[1]!.z + cs[2]!.z + cs[3]!.z) * 0.25,
  };
}

function distToPlinths(x: number, z: number, plinths: readonly Plinth[]): number {
  let minD = Infinity;
  for (let i = 0; i < plinths.length; i++) {
    const cs = plinths[i]!.corners;
    for (let k = 0; k < cs.length; k++) {
      const d = Math.hypot(x - cs[k]!.x, z - cs[k]!.z);
      if (d < minD) minD = d;
    }
  }
  return minD;
}

export class JiangnanEcologySimulator {
  private seed = 20260417;
  private ducks: DuckAgent[] = [];
  private alleyCats: AlleyCatAgent[] = [];
  private koi: KoiAgent[] = [];
  private swallows: SwallowAgent[] = [];
  private ripples: EcologyRippleEvent[] = [];
  private bounds: IslandBoundsLike = { centerX: 0, centerZ: 0, radiusXZ: 3.5, maxY: 2.5 };

  public rebuild(skeleton: Skeleton, bounds: IslandBoundsLike): void {
    this.seed = skeleton.seed;
    this.bounds = { ...bounds };
    this.ducks = [];
    this.alleyCats = [];
    this.koi = [];
    this.swallows = [];
    this.ripples = [];

    if (skeleton.plinths.length === 0) return;

    // 1. 游水白鸭/鸳鸯小群（在岛边浅水弯道编队游弋，严守离台基 >= 0.72）
    const duckOrbitR = Math.max(2.6, bounds.radiusXZ + 1.15);
    const duckCount = Math.min(MAX_DUCKS, skeleton.plinths.length >= 12 ? 5 : 3);
    const baseDuckAngle = hashFloat(this.seed, 17, 31, 5) * Math.PI * 2;
    for (let i = 0; i < duckCount; i++) {
      const flockIdx = i < 3 ? 0 : 1;
      const inFlock = i < 3 ? i : i - 3;
      const angle = baseDuckAngle + flockIdx * Math.PI + inFlock * 0.16;
      let r = duckOrbitR + (inFlock % 2) * 0.28;
      for (let g = 0; g < 6; g++) {
        const px = bounds.centerX + Math.cos(angle) * r;
        const pz = bounds.centerZ + Math.sin(angle) * r;
        if (distToPlinths(px, pz, skeleton.plinths) >= 0.78) break;
        r += 0.45;
      }
      const x = bounds.centerX + Math.cos(angle) * r;
      const z = bounds.centerZ + Math.sin(angle) * r;
      this.ducks.push({
        id: i,
        x,
        y: 0,
        z,
        yaw: Math.atan2(-Math.sin(angle), Math.cos(angle)),
        scale: 0.92 + hashFloat(this.seed, i, 43, 7) * 0.18,
        tintVariant: hashFloat(this.seed, i, 59, 11),
        swimPhase: i * 1.4,
        dipWeight: 0,
        dipTimer: 3.5 + hashFloat(this.seed, i, 71, 13) * 6.0,
        centerX: bounds.centerX,
        centerZ: bounds.centerZ,
        orbitAngle: angle,
        orbitRadius: r,
        orbitSpeed: (flockIdx === 0 ? 1 : -1) * (0.095 + inFlock * 0.004),
        fleeOffset: 0,
        rippleTimer: 0.8 + i * 0.4,
      });
    }

    // 2. 巷口地面花猫（在空台基石街慢走或伏卧打盹）
    const houseQuads = new Set<number>();
    for (const m of skeleton.masses) {
      for (const c of m.cells) {
        if (c.y === 1) houseQuads.add(c.quadId);
      }
    }
    const openPlinths = skeleton.plinths
      .filter((p) => !houseQuads.has(p.quadId))
      .sort((a, b) => a.quadId - b.quadId);

    if (openPlinths.length >= 2) {
      const catCount = Math.min(MAX_ALLEY_CATS, openPlinths.length >= 8 ? 2 : 1);
      for (let i = 0; i < catCount; i++) {
        const startIdx = Math.floor((i * openPlinths.length) / catCount);
        const startPos = plinthCenter(openPlinths[startIdx]!);
        // 挑选最多 4 个彼此邻近的空台基点作为花猫巡逻领地
        const territory: Vec3[] = [startPos];
        for (const p of openPlinths) {
          if (territory.length >= 4) break;
          const pc = plinthCenter(p);
          const last = territory[territory.length - 1]!;
          const d = Math.hypot(pc.x - last.x, pc.z - last.z);
          if (d > 0.35 && d < 1.65 && !territory.some((t) => Math.hypot(t.x - pc.x, t.z - pc.z) < 0.2)) {
            territory.push(pc);
          }
        }
        this.alleyCats.push({
          id: i,
          x: startPos.x,
          y: Math.max(PLINTH_HEIGHT, startPos.y),
          z: startPos.z,
          yaw: hashFloat(this.seed, i, 83, 17) * Math.PI * 2,
          scale: 0.88 + i * 0.08,
          tintVariant: hashFloat(this.seed, i, 97, 19),
          state: i === 0 ? 'walking' : 'sitting',
          stateTimer: 3.0 + i * 2.5,
          stridePhase: 0,
          walkWeight: i === 0 ? 1 : 0,
          tailPhase: i * 2.1,
          waypoints: territory,
          wpIdx: territory.length > 1 ? 1 : 0,
        });
      }
    }

    // 3. 水池（pond）与石拱桥（arch_bridge）阴影下的游动锦鲤
    const koiAnchors: Array<{ x: number; z: number; radius: number }> = [];
    for (const f of skeleton.features) {
      if (f.kind === 'pond') {
        koiAnchors.push({ x: f.pos.x, z: f.pos.z, radius: 0.34 });
      }
    }
    for (const sup of skeleton.supports) {
      if (sup.kind === 'arch_bridge') {
        koiAnchors.push({ x: sup.bottomPos.x, z: sup.bottomPos.z, radius: 0.46 });
      }
    }
    // 若尚无池与拱桥，但在河埠头外侧有静水，也可放入 2 条岸边小锦鲤增加生趣
    if (koiAnchors.length === 0) {
      for (const f of skeleton.features) {
        if (f.kind === 'dock') {
          const dl = Math.hypot(f.dir.x, f.dir.z) || 1;
          koiAnchors.push({
            x: f.pos.x + (f.dir.x / dl) * 0.9,
            z: f.pos.z + (f.dir.z / dl) * 0.9,
            radius: 0.42,
          });
          if (koiAnchors.length >= 2) break;
        }
      }
    }

    for (let i = 0; i < Math.min(MAX_KOI, koiAnchors.length * 3); i++) {
      const anchor = koiAnchors[i % koiAnchors.length]!;
      const ang = (i / 3) * Math.PI * 2 + hashFloat(this.seed, i, 127, 29);
      const r = anchor.radius * (0.55 + hashFloat(this.seed, i, 131, 31) * 0.45);
      this.koi.push({
        id: i,
        x: anchor.x + Math.cos(ang) * r,
        y: -0.028,
        z: anchor.z + Math.sin(ang) * r,
        yaw: Math.atan2(-Math.sin(ang), Math.cos(ang)),
        scale: 0.85 + hashFloat(this.seed, i, 137, 37) * 0.3,
        tintVariant: hashFloat(this.seed, i, 149, 41),
        swimPhase: i * 1.3,
        anchorX: anchor.x,
        anchorZ: anchor.z,
        radius: r,
        angle: ang,
        angularSpeed: (i % 2 === 0 ? 1 : -1) * (0.45 + hashFloat(this.seed, i, 157, 43) * 0.28),
      });
    }

    // 4. 细雨低飞雨燕（贴水掠飞，仅雨天显身）
    for (let i = 0; i < MAX_SWALLOWS; i++) {
      const rx = Math.max(3.6, bounds.radiusXZ + 1.45 + i * 0.55);
      const rz = Math.max(3.2, bounds.radiusXZ + 1.15 + i * 0.48);
      const ang = (i / MAX_SWALLOWS) * Math.PI * 2;
      this.swallows.push({
        id: i,
        x: bounds.centerX + Math.cos(ang) * rx,
        y: 0.55 + i * 0.18,
        z: bounds.centerZ + Math.sin(ang) * rz,
        pitch: 0,
        yaw: Math.atan2(-Math.sin(ang), Math.cos(ang)),
        roll: 0,
        scale: 0.88 + i * 0.06,
        flapPhase: i * 2.1,
        angle: ang,
        radiusX: rx,
        radiusZ: rz,
        speed: (0.42 + i * 0.05) * (i % 2 === 0 ? 1 : -1),
        height: 0.48 + i * 0.2,
        phase: i * 1.9,
        visible: false,
      });
    }
  }

  public getDucks(): readonly DuckAgent[] {
    return this.ducks;
  }

  public getAlleyCats(): readonly AlleyCatAgent[] {
    return this.alleyCats;
  }

  public getKoi(): readonly KoiAgent[] {
    return this.koi;
  }

  public getSwallows(): readonly SwallowAgent[] {
    return this.swallows;
  }

  public drainRipples(): EcologyRippleEvent[] {
    if (this.ripples.length === 0) return [];
    const out = this.ripples;
    this.ripples = [];
    return out;
  }

  /** 玩家落块或船只靠近时，惊动附近游鸭柔和游开避让 */
  public notifyDisturbance(x: number, z: number, radius = 2.6): void {
    for (const d of this.ducks) {
      if (Math.hypot(d.x - x, d.z - z) <= radius) {
        d.fleeOffset = Math.min(1.6, d.fleeOffset + 0.85);
        d.dipWeight = 0;
      }
    }
  }

  public step(
    dt: number,
    elapsedTime: number,
    rainIntensity: number,
    boatPositions: readonly Vec3[],
    residentPositions: readonly Vec3[],
  ): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));
    if (safeDt <= 0) return;

    // 1. 游水白鸭/鸳鸯群
    for (const d of this.ducks) {
      for (const bp of boatPositions) {
        if (Math.hypot(bp.x - d.x, bp.z - d.z) < 1.65) {
          d.fleeOffset = Math.min(1.5, d.fleeOffset + safeDt * 1.8);
        }
      }
      d.fleeOffset = Math.max(0, d.fleeOffset - safeDt * 0.35);

      d.dipTimer -= safeDt;
      if (d.dipTimer <= 0 && d.fleeOffset < 0.15) {
        if (d.dipWeight < 0.01) {
          d.dipTimer = 1.65;
          d.dipWeight = 1;
          this.ripples.push({ x: d.x, z: d.z, strength: 0.22 });
        } else {
          d.dipWeight = 0;
          d.dipTimer = 5.0 + hashFloat(this.seed, d.id, Math.floor(elapsedTime), 179) * 6.0;
        }
      }

      const moveMul = d.dipWeight > 0.2 ? 0.2 : 1.0 + d.fleeOffset * 0.45;
      d.orbitAngle += d.orbitSpeed * moveMul * safeDt;
      const effR = d.orbitRadius + d.fleeOffset;
      const nextX = d.centerX + Math.cos(d.orbitAngle) * effR;
      const nextZ = d.centerZ + Math.sin(d.orbitAngle) * effR;
      const vx = nextX - d.x;
      const vz = nextZ - d.z;
      d.x = nextX;
      d.z = nextZ;
      d.y = Math.sin(elapsedTime * 2.2 + d.id * 1.3) * 0.006;
      if (Math.hypot(vx, vz) > 0.0005) {
        d.yaw += wrapAngleDelta(Math.atan2(vx, vz), d.yaw) * Math.min(1, safeDt * 5.0);
      }
      d.swimPhase += safeDt * 4.2 * moveMul;

      d.rippleTimer -= safeDt;
      if (d.rippleTimer <= 0) {
        d.rippleTimer = 2.4 + d.id * 0.25;
        this.ripples.push({ x: d.x, z: d.z, strength: 0.14 });
      }
    }

    // 2. 巷口地面花猫
    for (const c of this.alleyCats) {
      c.tailPhase += safeDt * (c.state === 'sitting' ? 1.8 : 3.4);
      c.stateTimer -= safeDt;

      // 若有行人贴近则稍微驻足观望
      let residentNear = false;
      for (const rp of residentPositions) {
        if (Math.hypot(rp.x - c.x, rp.z - c.z) < 0.65) {
          residentNear = true;
          break;
        }
      }

      if (c.state === 'sitting' || residentNear || c.waypoints.length < 2) {
        c.walkWeight = Math.max(0, c.walkWeight - safeDt * 5.0);
        if (c.state === 'sitting' && c.stateTimer <= 0 && c.waypoints.length >= 2) {
          c.state = 'walking';
          c.stateTimer = 5.0 + hashFloat(this.seed, c.id, Math.floor(elapsedTime), 193) * 5.0;
          c.wpIdx = (c.wpIdx + 1) % c.waypoints.length;
        }
      } else {
        const target = c.waypoints[c.wpIdx]!;
        const dx = target.x - c.x;
        const dz = target.z - c.z;
        const dist = Math.hypot(dx, dz);
        if (dist < 0.08) {
          c.state = 'sitting';
          c.stateTimer = 4.5 + hashFloat(this.seed, c.id, c.wpIdx, 199) * 5.5;
          c.walkWeight = 0;
        } else {
          const step = Math.min(dist, 0.28 * safeDt);
          c.x += (dx / dist) * step;
          c.z += (dz / dist) * step;
          c.y = Math.max(PLINTH_HEIGHT, target.y);
          c.yaw += wrapAngleDelta(Math.atan2(dx, dz), c.yaw) * Math.min(1, safeDt * 6.0);
          c.stridePhase += step * 11.0;
          c.walkWeight = 1;
        }
      }
    }

    // 3. 池/桥下锦鲤
    for (const k of this.koi) {
      k.angle += k.angularSpeed * safeDt;
      const nx = k.anchorX + Math.cos(k.angle) * k.radius;
      const nz = k.anchorZ + Math.sin(k.angle) * k.radius;
      const dx = nx - k.x;
      const dz = nz - k.z;
      k.x = nx;
      k.z = nz;
      if (Math.hypot(dx, dz) > 0.0002) {
        k.yaw = Math.atan2(dx, dz);
      }
      k.swimPhase += safeDt * 6.5;
    }

    // 4. 细雨低飞雨燕（雨量 > 0.12 时现身贴水掠飞）
    const rainActive = rainIntensity > 0.12;
    for (const s of this.swallows) {
      s.visible = rainActive;
      if (!rainActive) continue;
      s.angle += s.speed * safeDt;
      const nx = this.bounds.centerX + Math.cos(s.angle) * s.radiusX + Math.sin(s.angle * 2 + s.phase) * 0.4;
      const nz = this.bounds.centerZ + Math.sin(s.angle) * s.radiusZ + Math.cos(s.angle * 1.7 + s.phase) * 0.35;
      const ny = s.height + Math.sin(elapsedTime * 2.4 + s.phase) * 0.24;
      const dx = nx - s.x;
      const dy = ny - s.y;
      const dz = nz - s.z;
      s.x = nx;
      s.y = ny;
      s.z = nz;
      s.yaw = Math.atan2(dx, dz);
      s.pitch = -Math.atan2(dy, Math.hypot(dx, dz) + 0.05) * 0.7;
      s.roll = Math.sin(s.angle * 2 + s.phase) * 0.35;
      s.flapPhase += safeDt * 15.0;
    }
  }
}
