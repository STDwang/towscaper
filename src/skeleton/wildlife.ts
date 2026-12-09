import { PLINTH_HEIGHT } from './constants';
import { hashFloat } from './hash';
import type { LifeProp } from './props';
import { roofWorldYAt } from './roofField';
import type { Plinth, Skeleton, Vec3 } from './types';

/**
 * S3 生灵（麻雀、白鹭、晒太阳屋顶猫、慢漂乌篷船、撑伞行人）数量封顶常量。
 * 全物种合并进单一 InstancedMesh（living-world-instanced），净增 0 Draw Calls。
 */
export const WILDLIFE_CAPS = {
  sparrows: 4,
  egrets: 3,
  roofCats: 2,
  driftingBoats: 2,
  umbrellaWalkers: 2,
} as const;

export const MAX_LIVING_INSTANCES =
  WILDLIFE_CAPS.sparrows +
  WILDLIFE_CAPS.egrets +
  WILDLIFE_CAPS.roofCats +
  WILDLIFE_CAPS.driftingBoats +
  WILDLIFE_CAPS.umbrellaWalkers;

export type WildlifeSpeciesId =
  | 'sparrow'
  | 'egret'
  | 'roof_cat'
  | 'drifting_boat'
  | 'umbrella_walker';

export interface WildlifeSpec {
  readonly id: WildlifeSpeciesId;
  readonly label: string;
  readonly condition: string;
  readonly animation: string;
  readonly maxCount: number;
  readonly minClearance: number;
}

export const WILDLIFE_SPECS: Readonly<Record<WildlifeSpeciesId, WildlifeSpec>> = {
  sparrow: {
    id: 'sparrow',
    label: '檐脊麻雀',
    condition: '屋脊（roof.ridge）与斜坡屋檐（roof.edges eave），避开屋顶猫与烟囱',
    animation: '停歇轻颤、建拆邻近惊飞盘旋、数秒后回落停歇',
    maxCount: WILDLIFE_CAPS.sparrows,
    minClearance: 0.45,
  },
  egret: {
    id: 'egret',
    label: '栏畔白鹭',
    condition: '临水石栏杆寻杖顶（supportY + 0.215）与空台基临水角位',
    animation: '优雅立姿、邻近增删惊飞高盘、大翼缓振、数秒后归巢停歇',
    maxCount: WILDLIFE_CAPS.egrets,
    minClearance: 0.55,
  },
  roof_cat: {
    id: 'roof_cat',
    label: '晒太阳屋顶猫',
    condition: '向阳双坡/合院屋脊中段（非平露台/非攒尖顶，避开烟囱 >= 0.55）',
    animation: '蜷卧呼吸起伏 + 尾尖缓慢摇摆',
    maxCount: WILDLIFE_CAPS.roofCats,
    minClearance: 0.55,
  },
  drifting_boat: {
    id: 'drifting_boat',
    label: '慢漂乌篷船',
    condition: '岛周开阔水道闭合环线（全程距全部台基/拱脚/停泊船 >= 1.20）',
    animation: '缓缓滑行、船身微荡、船尾摇橹摆动与轻水痕涟漪',
    maxCount: WILDLIFE_CAPS.driftingBoats,
    minClearance: 1.2,
  },
  umbrella_walker: {
    id: 'umbrella_walker',
    label: '撑油纸伞行人',
    condition: '连通空台基临水步道/近桥青石巷（>=2 格连通，避让墙体与地面小物）',
    animation: '缓步往返、步履轻晃、竹骨油纸伞微倾、两端驻足转身',
    maxCount: WILDLIFE_CAPS.umbrellaWalkers,
    minClearance: 0.28,
  },
};

export interface WildlifePerch {
  key: string;
  kind: 'sparrow' | 'egret';
  surface: 'roof_ridge' | 'roof_eave' | 'railing' | 'dock_corner';
  pos: Vec3;
  supportY: number;
  heading: number;
  roofId?: number;
}

export interface RoofCatSpot {
  id: string;
  roofId: number;
  pos: Vec3;
  supportY: number;
  heading: number;
  scale: number;
  variant: number;
  phase: number;
}

export interface DriftingBoatRoute {
  id: string;
  centerX: number;
  centerZ: number;
  direction: 1 | -1;
  /** 整圈周期（秒），慢速悠闲漂行 */
  periodSeconds: number;
  /** 初始相位 0..1 */
  initialPhase: number;
  scale: number;
  variant: number;
  phase: number;
  /** 顺时针/逆时针闭合平滑航点（y 恒为 0） */
  waypoints: Vec3[];
  /** 预校验的最小离岸/离船净空 */
  minClearance: number;
}

export interface WalkerPath {
  id: string;
  /** 沿空台基连通中心折线（y 恒为 supportY） */
  points: Vec3[];
  supportY: number;
  /** 行走线速度（世界单位/秒） */
  speed: number;
  /** 初始进度 0..1 */
  initialProgress: number;
  scale: number;
  variant: number;
  phase: number;
  quadIds: number[];
}

export interface WildlifePlan {
  sparrowPerches: WildlifePerch[];
  egretPerches: WildlifePerch[];
  roofCats: RoofCatSpot[];
  driftingBoats: DriftingBoatRoute[];
  umbrellaWalkers: WalkerPath[];
}

export interface SampledBoatPose {
  pos: Vec3;
  heading: number;
  oarPhase: number;
  bobY: number;
  roll: number;
}

export interface SampledWalkerPose {
  pos: Vec3;
  heading: number;
  stridePhase: number;
  walking: number;
}

const RAILING_TOP_OFFSET = 0.215;

function plinthCenter(p: Plinth): Vec3 {
  const c = p.corners;
  return {
    x: (c[0].x + c[1].x + c[2].x + c[3].x) * 0.25,
    y: p.height,
    z: (c[0].z + c[1].z + c[2].z + c[3].z) * 0.25,
  };
}

function cornerKeyXZ(v: Vec3): string {
  return `${Math.round(v.x * 20)},${Math.round(v.z * 20)}`;
}

function dist2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

function distPointToSeg2D(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq < 1e-8) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  return Math.hypot(px - (ax + abx * t), pz - (az + abz * t));
}

function distToPlinth2D(px: number, pz: number, plinth: Plinth): number {
  const cs = plinth.corners;
  let minD = Infinity;
  for (let i = 0; i < cs.length; i++) {
    const a = cs[i];
    const b = cs[(i + 1) % cs.length];
    const d = distPointToSeg2D(px, pz, a.x, a.z, b.x, b.z);
    if (d < minD) minD = d;
  }
  const c = plinthCenter(plinth);
  const dc = Math.hypot(px - c.x, pz - c.z);
  if (dc < minD) minD = dc;
  return minD;
}

/**
 * 判断二维点是否在凸四边形内（严格内缩 margin，确保行人绝不贴边悬空或穿墙）。
 */
function clampInsidePlinth(px: number, pz: number, plinth: Plinth, shrink = 0.62): { x: number; z: number } {
  const c = plinthCenter(plinth);
  // 限制位移在中心到最近边中点距离的 shrink 倍以内
  let minHalfSpan = Infinity;
  for (let i = 0; i < plinth.corners.length; i++) {
    const a = plinth.corners[i];
    const b = plinth.corners[(i + 1) % plinth.corners.length];
    const d = distPointToSeg2D(c.x, c.z, a.x, a.z, b.x, b.z);
    if (d < minHalfSpan) minHalfSpan = d;
  }
  const maxOffset = Math.max(0.05, minHalfSpan * shrink);
  const dx = px - c.x;
  const dz = pz - c.z;
  const dist = Math.hypot(dx, dz);
  if (dist <= maxOffset || dist < 1e-6) return { x: px, z: pz };
  return {
    x: c.x + (dx / dist) * maxOffset,
    z: c.z + (dz / dist) * maxOffset,
  };
}

/**
 * 确定性 S3 生灵布局求解器：
 * - 零 Math.random()，完全由 skeleton、lifeProps 与 seed 决定；
 * - 严控 WILDLIFE_CAPS 数量上限；
 * - 严格保证所有停歇/落地/屋顶猫/行人均满足 |pos.y - supportY| <= 0.025；
 * - 慢漂乌篷船环线全程校验离岸/离船净空 >= 1.20，绝不穿模撞岛；
 * - 撑伞行人严格限定在连通空台基临水步道/近桥青石巷内，绝不穿入屋墙或庭院树。
 */
export function evaluateWildlifePlan(
  skeleton: Skeleton,
  lifeProps: readonly LifeProp[],
  seed = 20260417,
): WildlifePlan {
  const emptyPlan: WildlifePlan = {
    sparrowPerches: [],
    egretPerches: [],
    roofCats: [],
    driftingBoats: [],
    umbrellaWalkers: [],
  };
  if (skeleton.plinths.length === 0 && skeleton.roofs.length === 0) {
    return emptyPlan;
  }

  const chimneys = skeleton.anchors.filter((a) => a.kind === 'chimney');
  const mooredBoats = lifeProps.filter((p) => p.kind === 'boat');
  const railings = lifeProps.filter((p) => p.kind === 'stone_railing' && p.a && p.b);

  // ---------------------------------------------------------------------------
  // 1) 屋顶猫（Roof Cats）：优先向阳双坡/合院屋脊中段，最多 2 只
  // ---------------------------------------------------------------------------
  interface CatCandidate {
    spot: RoofCatSpot;
    score: number;
  }
  const catCandidates: CatCandidate[] = [];
  for (const roof of skeleton.roofs) {
    if (roof.pClass === 'P4' || roof.kind === 'spire' || !roof.ridge) continue;
    // 一层至三层低矮向阳屋顶优先，观感最佳
    if (roof.level > 3) continue;
    const [r0, r1] = roof.ridge;
    const dx = r1.x - r0.x;
    const dz = r1.z - r0.z;
    const ridgeLen = Math.hypot(dx, dz);
    if (ridgeLen < 0.48) continue;

    const t = 0.36 + hashFloat(roof.id, 1, seed, 910) * 0.28;
    const x = r0.x + dx * t;
    const z = r0.z + dz * t;
    const supportY = roofWorldYAt(roof, x, z);

    // 避开烟囱 >= 0.55
    if (chimneys.some((ch) => dist2D(ch.pos.x, ch.pos.z, x, z) < 0.55)) continue;

    const heading = Math.atan2(dx, dz) + (hashFloat(roof.id, 2, seed, 911) < 0.5 ? 0 : Math.PI);
    // 优先选屋脊长、靠近一层/二层且朝向前景阳光面的屋顶
    const levelBonus = roof.level <= 2 ? 0 : 0.35;
    const lengthBonus = Math.max(0, 1.0 - ridgeLen * 0.35);
    const score = levelBonus + lengthBonus + hashFloat(roof.id, 3, seed, 912) * 0.25;

    catCandidates.push({
      spot: {
        id: `cat_${roof.id}`,
        roofId: roof.id,
        pos: { x, y: supportY, z },
        supportY,
        heading,
        scale: 0.94 + hashFloat(roof.id, 4, seed, 913) * 0.14,
        variant: Math.floor(hashFloat(roof.id, 5, seed, 914) * 2), // 0 = 橘白花猫, 1 = 狸花/玄白猫
        phase: hashFloat(roof.id, 6, seed, 915) * Math.PI * 2,
      },
      score,
    });
  }
  catCandidates.sort((a, b) => a.score - b.score);
  const roofCats: RoofCatSpot[] = [];
  for (const c of catCandidates) {
    if (roofCats.length >= WILDLIFE_CAPS.roofCats) break;
    if (roofCats.some((ex) => dist2D(ex.pos.x, ex.pos.z, c.spot.pos.x, c.spot.pos.z) < 1.35)) {
      continue;
    }
    roofCats.push(c.spot);
  }

  // ---------------------------------------------------------------------------
  // 2) 麻雀停歇点（屋脊 + 屋檐，避开屋顶猫与烟囱）
  // ---------------------------------------------------------------------------
  const sparrowPerches: WildlifePerch[] = [];
  for (const roof of skeleton.roofs) {
    if (roof.pClass === 'P4') continue;

    // 2a. 屋脊停歇点（优先，还原 AI_C12_roofs 麻雀栖于青瓦正脊）
    if (roof.ridge && roof.kind !== 'spire') {
      const [r0, r1] = roof.ridge;
      const dx = r1.x - r0.x;
      const dz = r1.z - r0.z;
      const len = Math.hypot(dx, dz);
      if (len >= 0.42) {
        const heading = Math.atan2(dx, dz);
        const slots = len >= 0.95 ? [0.24, 0.76] : [0.5];
        for (let s = 0; s < slots.length; s++) {
          const x = r0.x + dx * slots[s];
          const z = r0.z + dz * slots[s];
          if (roofCats.some((cat) => dist2D(cat.pos.x, cat.pos.z, x, z) < 0.45)) continue;
          if (chimneys.some((ch) => dist2D(ch.pos.x, ch.pos.z, x, z) < 0.42)) continue;
          const supportY = roofWorldYAt(roof, x, z);
          sparrowPerches.push({
            key: `ridge:${roof.id}:${s}`,
            kind: 'sparrow',
            surface: 'roof_ridge',
            pos: { x, y: supportY, z },
            supportY,
            heading,
            roofId: roof.id,
          });
        }
      }
    }

    // 2b. 屋檐停歇点
    const eaves = roof.edges?.filter((e) => e.kind === 'eave') ?? [];
    for (let edgeIdx = 0; edgeIdx < eaves.length; edgeIdx++) {
      const edge = eaves[edgeIdx];
      const dx = edge.b.x - edge.a.x;
      const dz = edge.b.z - edge.a.z;
      if (Math.hypot(dx, dz) < 0.36) continue;
      for (const [slot, t] of [0.34, 0.66].entries()) {
        const x = edge.a.x + dx * t;
        const z = edge.a.z + dz * t;
        if (roofCats.some((cat) => dist2D(cat.pos.x, cat.pos.z, x, z) < 0.45)) continue;
        const supportY = roofWorldYAt(roof, x, z);
        sparrowPerches.push({
          key: `eave:${roof.id}:${edgeIdx}:${slot}`,
          kind: 'sparrow',
          surface: 'roof_eave',
          pos: { x, y: supportY, z },
          supportY,
          heading: Math.atan2(dx, dz),
          roofId: roof.id,
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3) 白鹭停歇点（临水石栏杆寻杖顶 + 空台基临水埠头/水角，还原 AI_C14_bridge）
  // ---------------------------------------------------------------------------
  const egretPerches: WildlifePerch[] = [];
  for (let i = 0; i < railings.length; i++) {
    const r = railings[i];
    if (!r.a || !r.b) continue;
    const dx = r.b.x - r.a.x;
    const dz = r.b.z - r.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.32) continue;
    const t = 0.38 + hashFloat(i, 1, seed, 920) * 0.24;
    const x = r.a.x + dx * t;
    const z = r.a.z + dz * t;
    const supportY = r.supportY + RAILING_TOP_OFFSET;
    // 朝向水面外侧略偏
    const heading = Math.atan2(r.dir.x, r.dir.z) + (hashFloat(i, 2, seed, 921) - 0.5) * 0.45;
    egretPerches.push({
      key: `rail:${i}`,
      kind: 'egret',
      surface: 'railing',
      pos: { x, y: supportY, z },
      supportY,
      heading,
    });
  }

  const occupiedPlinthQuads = new Set<number>();
  for (const m of skeleton.masses) {
    for (const c of m.cells) {
      if (c.y === 1) occupiedPlinthQuads.add(c.quadId);
    }
  }

  for (const plinth of skeleton.plinths) {
    if (occupiedPlinthQuads.has(plinth.quadId)) continue;
    for (const we of plinth.waterEdges) {
      const dx = we.b.x - we.a.x;
      const dz = we.b.z - we.a.z;
      if (Math.hypot(dx, dz) < 0.35) continue;
      // 避开已有石栏杆的边（栏杆顶已作为优先停歇点）
      const mx = (we.a.x + we.b.x) * 0.5 - we.outward.x * 0.12;
      const mz = (we.a.z + we.b.z) * 0.5 - we.outward.z * 0.12;
      if (railings.some((r) => dist2D(r.pos.x, r.pos.z, mx, mz) < 0.42)) continue;
      const supportY = plinth.height;
      egretPerches.push({
        key: `dock:${plinth.quadId}:${we.edgeIdx}`,
        kind: 'egret',
        surface: 'dock_corner',
        pos: { x: mx, y: supportY, z: mz },
        supportY,
        heading: Math.atan2(we.outward.x, we.outward.z),
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 4) 慢漂乌篷船（Drifting Canopy Boats）：岛周闭合安全水道环线，最多 2 条
  // ---------------------------------------------------------------------------
  const driftingBoats: DriftingBoatRoute[] = [];
  if (skeleton.plinths.length > 0) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of skeleton.plinths) {
      for (const c of p.corners) {
        if (c.x < minX) minX = c.x;
        if (c.x > maxX) maxX = c.x;
        if (c.z < minZ) minZ = c.z;
        if (c.z > maxZ) maxZ = c.z;
      }
    }
    const centerX = (minX + maxX) * 0.5;
    const centerZ = (minZ + maxZ) * 0.5;
    const baseRadius = Math.max(1.8, Math.hypot(maxX - minX, maxZ - minZ) * 0.5);

    // 收集全部障碍点（拱桥落水墩、停泊乌篷船、荷花河灯）
    const waterObstacles: Array<{ x: number; z: number; pad: number }> = [];
    for (const s of skeleton.supports) {
      waterObstacles.push({ x: s.bottomPos.x, z: s.bottomPos.z, pad: 1.25 });
    }
    for (const b of mooredBoats) {
      waterObstacles.push({ x: b.pos.x, z: b.pos.z, pad: 1.35 });
    }

    const boatCount = skeleton.plinths.length >= 10 ? WILDLIFE_CAPS.driftingBoats : 1;
    const SAMPLE_COUNT = 36;

    const minDistToObstacles = (px: number, pz: number, targetClearance: number): number => {
      let minD = Infinity;
      for (let pi = 0; pi < skeleton.plinths.length; pi++) {
        const d = distToPlinth2D(px, pz, skeleton.plinths[pi]);
        if (d < minD) minD = d;
      }
      for (let oi = 0; oi < waterObstacles.length; oi++) {
        const ob = waterObstacles[oi];
        const d = dist2D(px, pz, ob.x, ob.z) - (ob.pad - targetClearance);
        if (d < minD) minD = d;
      }
      return minD;
    };

    for (let bi = 0; bi < boatCount; bi++) {
      const targetClearance = 1.62 + bi * 0.92;
      const radii = new Float64Array(SAMPLE_COUNT);

      for (let k = 0; k < SAMPLE_COUNT; k++) {
        const theta = (k / SAMPLE_COUNT) * Math.PI * 2;
        const dirX = Math.cos(theta);
        const dirZ = Math.sin(theta);

        // 从最小基准半径出发，逐步外推直到距所有台基与水面障碍 >= targetClearance
        let r = Math.max(2.6, baseRadius * 0.72) + bi * 0.85;
        for (let iter = 0; iter < 48; iter++) {
          const px = centerX + dirX * r;
          const pz = centerZ + dirZ * r;
          const minD = minDistToObstacles(px, pz, targetClearance);
          if (minD >= targetClearance) break;
          r += Math.max(0.18, targetClearance - minD + 0.1);
        }
        // 非负自然波动（只向外微扬，绝不内缩侵犯净空）
        r += (0.5 + 0.5 * Math.sin(theta * 2 + bi * 1.9 + seed * 0.001)) * 0.22;
        radii[k] = r;
      }

      // 两轮向外平滑 + 相邻航点中点二次净空校核，确保 Catmull-Rom 插值全程不内切半岛
      for (let pass = 0; pass < 3; pass++) {
        const next = new Float64Array(SAMPLE_COUNT);
        for (let k = 0; k < SAMPLE_COUNT; k++) {
          const prev = radii[(k - 1 + SAMPLE_COUNT) % SAMPLE_COUNT];
          const curr = radii[k];
          const nxt = radii[(k + 1) % SAMPLE_COUNT];
          next[k] = Math.max(curr, prev * 0.25 + curr * 0.5 + nxt * 0.25);
        }
        radii.set(next);

        for (let k = 0; k < SAMPLE_COUNT; k++) {
          const kNext = (k + 1) % SAMPLE_COUNT;
          const th0 = (k / SAMPLE_COUNT) * Math.PI * 2;
          const th1 = (kNext / SAMPLE_COUNT) * Math.PI * 2;
          const mx = centerX + (Math.cos(th0) * radii[k] + Math.cos(th1) * radii[kNext]) * 0.5;
          const mz = centerZ + (Math.sin(th0) * radii[k] + Math.sin(th1) * radii[kNext]) * 0.5;
          const midD = minDistToObstacles(mx, mz, targetClearance);
          if (midD < targetClearance) {
            const push = targetClearance - midD + 0.18;
            radii[k] += push;
            radii[kNext] += push;
          }
        }
      }

      const waypoints: Vec3[] = [];
      let verifiedMinClearance = Infinity;
      for (let k = 0; k < SAMPLE_COUNT; k++) {
        const theta = (k / SAMPLE_COUNT) * Math.PI * 2;
        const wx = centerX + Math.cos(theta) * radii[k];
        const wz = centerZ + Math.sin(theta) * radii[k];
        waypoints.push({ x: wx, y: 0, z: wz });
        for (let pi = 0; pi < skeleton.plinths.length; pi++) {
          const d = distToPlinth2D(wx, wz, skeleton.plinths[pi]);
          if (d < verifiedMinClearance) verifiedMinClearance = d;
        }
        for (let mi = 0; mi < mooredBoats.length; mi++) {
          const d = dist2D(wx, wz, mooredBoats[mi].pos.x, mooredBoats[mi].pos.z);
          if (d < verifiedMinClearance) verifiedMinClearance = d;
        }
      }

      driftingBoats.push({
        id: `drifting_boat_${bi}`,
        centerX,
        centerZ,
        direction: bi % 2 === 0 ? 1 : -1,
        periodSeconds: 46 + bi * 18 + hashFloat(bi, 1, seed, 930) * 10,
        // 首船初始位于前景可见象限（左下至右下河道）
        initialPhase: bi === 0 ? 0.12 : 0.62,
        scale: 0.96 + hashFloat(bi, 2, seed, 931) * 0.12,
        variant: bi % 2,
        phase: hashFloat(bi, 3, seed, 932) * Math.PI * 2,
        waypoints,
        minClearance: Number.isFinite(verifiedMinClearance) ? verifiedMinClearance : targetClearance,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // 5) 撑油纸伞行人（Umbrella Walkers）：连通空台基临水步道/近桥巷道，最多 2 人
  // ---------------------------------------------------------------------------
  const umbrellaWalkers: WalkerPath[] = [];
  const treeBlockingSpots = lifeProps.filter(
    (p) => p.kind === 'courtyard_tree' || p.kind === 'drying_rack',
  );
  const groundProps = lifeProps.filter(
    (p) =>
      p.kind === 'potted_plant' ||
      p.kind === 'potted_plum' ||
      p.kind === 'water_jar' ||
      p.kind === 'bamboo_chair' ||
      p.kind === 'bench' ||
      p.kind === 'stone_lantern',
  );

  // 找出所有可步行空台基（无 1 层建筑体块，且不被庭院树占据中心）
  const walkablePlinths: Plinth[] = [];
  const plinthByQuad = new Map<number, Plinth>();
  for (const plinth of skeleton.plinths) {
    if (occupiedPlinthQuads.has(plinth.quadId)) continue;
    const c = plinthCenter(plinth);
    // 若该空台基正中有天井院小树或立式晾衣架，则不将其作为人行道格
    if (
      treeBlockingSpots.some(
        (tp) =>
          Math.abs(tp.pos.y - plinth.height) < 0.2 && dist2D(tp.pos.x, tp.pos.z, c.x, c.z) < 0.34,
      )
    ) {
      continue;
    }
    walkablePlinths.push(plinth);
    plinthByQuad.set(plinth.quadId, plinth);
  }

  // 通过共享 2 个角点构建空台基邻接图（纯骨架运算，零外部依赖）
  const cornerToQuads = new Map<string, number[]>();
  for (const p of walkablePlinths) {
    for (const c of p.corners) {
      const k = cornerKeyXZ(c);
      let list = cornerToQuads.get(k);
      if (!list) {
        list = [];
        cornerToQuads.set(k, list);
      }
      if (!list.includes(p.quadId)) list.push(p.quadId);
    }
  }

  const adj = new Map<number, number[]>();
  for (const p of walkablePlinths) adj.set(p.quadId, []);
  for (let i = 0; i < walkablePlinths.length; i++) {
    const a = walkablePlinths[i];
    const sharedCounts = new Map<number, number>();
    for (const c of a.corners) {
      const neighbors = cornerToQuads.get(cornerKeyXZ(c)) ?? [];
      for (const qId of neighbors) {
        if (qId === a.quadId) continue;
        sharedCounts.set(qId, (sharedCounts.get(qId) ?? 0) + 1);
      }
    }
    for (const [qId, count] of sharedCounts.entries()) {
      if (count >= 2) {
        adj.get(a.quadId)!.push(qId);
      }
    }
  }
  for (const list of adj.values()) {
    list.sort((a, b) => a - b);
  }

  // 为每个空台基计算“临水/近桥/有栏杆”观赏权重
  const bridgeSpots = skeleton.supports.filter(
    (s) => s.kind === 'arch_bridge' || s.kind === 'street_arch',
  );
  const quadScenicScore = new Map<number, number>();
  for (const p of walkablePlinths) {
    const c = plinthCenter(p);
    let score = 0;
    if (p.waterEdges.length > 0) score += 2.0;
    if (railings.some((r) => dist2D(r.pos.x, r.pos.z, c.x, c.z) < 0.72)) score += 1.8;
    if (bridgeSpots.some((b) => dist2D(b.bottomPos.x, b.bottomPos.z, c.x, c.z) < 1.65)) {
      score += 2.2;
    }
    quadScenicScore.set(p.quadId, score);
  }

  // 贪心抽取最多 2 条互不重叠的连通步行路径（优先长、直、临水近桥）
  const usedWalkerQuads = new Set<number>();
  const orderedStarts = [...walkablePlinths].sort((a, b) => {
    const degA = adj.get(a.quadId)?.length ?? 0;
    const degB = adj.get(b.quadId)?.length ?? 0;
    // 优先端点（度=1）且景观分高者，容易抽出完整贯通长廊
    const endBonusA = degA === 1 ? 1.2 : 0;
    const endBonusB = degB === 1 ? 1.2 : 0;
    const scoreA = (quadScenicScore.get(a.quadId) ?? 0) + endBonusA;
    const scoreB = (quadScenicScore.get(b.quadId) ?? 0) + endBonusB;
    if (Math.abs(scoreB - scoreA) > 1e-4) return scoreB - scoreA;
    return a.quadId - b.quadId;
  });

  const candidatePaths: Array<{ quadIds: number[]; score: number }> = [];
  for (const start of orderedStarts) {
    if (usedWalkerQuads.has(start.quadId)) continue;
    const chain: number[] = [start.quadId];
    const visited = new Set<number>([start.quadId]);
    let prevDirX = 0;
    let prevDirZ = 0;

    while (chain.length < 5) {
      const currId = chain[chain.length - 1];
      const currP = plinthByQuad.get(currId)!;
      const currC = plinthCenter(currP);
      const nbs = (adj.get(currId) ?? []).filter(
        (id) => !visited.has(id) && !usedWalkerQuads.has(id),
      );
      if (nbs.length === 0) break;

      let bestNb = -1;
      let bestScore = -Infinity;
      for (const nbId of nbs) {
        const nbP = plinthByQuad.get(nbId)!;
        const nbC = plinthCenter(nbP);
        const dx = nbC.x - currC.x;
        const dz = nbC.z - currC.z;
        const len = Math.hypot(dx, dz) || 1;
        const nx = dx / len;
        const nz = dz / len;
        let s = quadScenicScore.get(nbId) ?? 0;
        // 鼓励直线顺滑延伸，避免折返
        if (chain.length >= 2) {
          const dot = nx * prevDirX + nz * prevDirZ;
          s += dot * 2.4;
        }
        if (s > bestScore) {
          bestScore = s;
          bestNb = nbId;
        }
      }
      if (bestNb < 0) break;
      const nbC = plinthCenter(plinthByQuad.get(bestNb)!);
      const dx = nbC.x - currC.x;
      const dz = nbC.z - currC.z;
      const len = Math.hypot(dx, dz) || 1;
      prevDirX = dx / len;
      prevDirZ = dz / len;
      chain.push(bestNb);
      visited.add(bestNb);
    }

    if (chain.length >= 2) {
      let totalScore = chain.length * 1.5;
      for (const qId of chain) totalScore += quadScenicScore.get(qId) ?? 0;
      candidatePaths.push({ quadIds: chain, score: totalScore });
      for (const qId of chain) usedWalkerQuads.add(qId);
    }
  }

  candidatePaths.sort((a, b) => b.score - a.score);
  for (let wi = 0; wi < Math.min(WILDLIFE_CAPS.umbrellaWalkers, candidatePaths.length); wi++) {
    const cp = candidatePaths[wi];
    const points: Vec3[] = [];
    for (const qId of cp.quadIds) {
      const p = plinthByQuad.get(qId)!;
      const c = plinthCenter(p);
      let px = c.x;
      let pz = c.z;
      // 轻推避开临近地面小物（盆栽、竹椅、坛罐等）
      for (const gp of groundProps) {
        if (Math.abs(gp.pos.y - p.height) > 0.2) continue;
        const dx = px - gp.pos.x;
        const dz = pz - gp.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 0.32 && d > 1e-4) {
          const push = 0.34 - d;
          px += (dx / d) * push;
          pz += (dz / d) * push;
        }
      }
      const safe = clampInsidePlinth(px, pz, p, 0.56);
      points.push({ x: safe.x, y: p.height, z: safe.z });
    }
    const supportY = plinthByQuad.get(cp.quadIds[0])?.height ?? PLINTH_HEIGHT;
    umbrellaWalkers.push({
      id: `walker_${wi}`,
      points,
      supportY,
      speed: 0.24 + hashFloat(wi, 1, seed, 940) * 0.08,
      initialProgress: 0.22 + wi * 0.42,
      scale: 0.96 + hashFloat(wi, 2, seed, 941) * 0.1,
      variant: wi % 2, // 0 = 杏黄竹伞青衫客, 1 = 素米油纸伞月白衫
      phase: hashFloat(wi, 3, seed, 942) * Math.PI * 2,
      quadIds: cp.quadIds,
    });
  }

  return {
    sparrowPerches,
    egretPerches,
    roofCats,
    driftingBoats,
    umbrellaWalkers,
  };
}

/**
 * 采样慢漂乌篷船在时刻 elapsedTime 的精确世界坐标、航向与摇橹相位（纯数学，可单测）。
 */
export function sampleBoatRoute(route: DriftingBoatRoute, elapsedTime: number): SampledBoatPose {
  const pts = route.waypoints;
  const n = pts.length;
  if (n === 0) {
    return { pos: { x: 0, y: 0, z: 0 }, heading: 0, oarPhase: 0, bobY: 0, roll: 0 };
  }
  const period = Math.max(8, route.periodSeconds);
  const rawU = route.initialPhase + (elapsedTime / period) * route.direction;
  const u = ((rawU % 1) + 1) % 1;
  const fIdx = u * n;
  const i0 = Math.floor(fIdx) % n;
  const i1 = (i0 + 1) % n;
  const iPrev = (i0 - 1 + n) % n;
  const iNext = (i1 + 1) % n;
  const frac = fIdx - Math.floor(fIdx);

  // Catmull-Rom 闭合平滑插值，航迹如画笔游丝般自然
  const p0 = pts[iPrev];
  const p1 = pts[i0];
  const p2 = pts[i1];
  const p3 = pts[iNext];
  const t = frac;
  const t2 = t * t;
  const t3 = t2 * t;

  const cr = (v0: number, v1: number, v2: number, v3: number): number =>
    0.5 *
    (2 * v1 +
      (-v0 + v2) * t +
      (2 * v0 - 5 * v1 + 4 * v2 - v3) * t2 +
      (-v0 + 3 * v1 - 3 * v2 + v3) * t3);

  const crTan = (v0: number, v1: number, v2: number, v3: number): number =>
    0.5 *
    ((-v0 + v2) +
      2 * (2 * v0 - 5 * v1 + 4 * v2 - v3) * t +
      3 * (-v0 + 3 * v1 - 3 * v2 + v3) * t2);

  const x = cr(p0.x, p1.x, p2.x, p3.x);
  const z = cr(p0.z, p1.z, p2.z, p3.z);
  const tx = crTan(p0.x, p1.x, p2.x, p3.x) * route.direction;
  const tz = crTan(p0.z, p1.z, p2.z, p3.z) * route.direction;
  const heading = Math.atan2(tx, tz);

  return {
    pos: { x, y: 0, z },
    heading,
    oarPhase: elapsedTime * 2.15 + route.phase,
    bobY: Math.sin(elapsedTime * 1.65 + route.phase) * 0.008,
    roll: Math.sin(elapsedTime * 1.35 + route.phase * 1.3) * 0.032,
  };
}

/**
 * 采样撑油纸伞行人在时刻 elapsedTime 的精确步道位置、朝向与步态相位（纯数学，可单测）。
 * 在路径两端短暂停留（0.7s）后优雅转身往返。
 */
export function sampleWalkerPath(path: WalkerPath, elapsedTime: number): SampledWalkerPose {
  const pts = path.points;
  if (pts.length === 0) {
    return { pos: { x: 0, y: path.supportY, z: 0 }, heading: 0, stridePhase: 0, walking: 0 };
  }
  if (pts.length === 1) {
    return {
      pos: { x: pts[0].x, y: path.supportY, z: pts[0].z },
      heading: 0,
      stridePhase: 0,
      walking: 0,
    };
  }

  // 计算折线累计长度
  const segLens: number[] = [];
  let totalLen = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const l = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].z - pts[i].z);
    segLens.push(l);
    totalLen += l;
  }
  if (totalLen < 1e-4) {
    return {
      pos: { x: pts[0].x, y: path.supportY, z: pts[0].z },
      heading: 0,
      stridePhase: 0,
      walking: 0,
    };
  }

  const walkDur = totalLen / Math.max(0.08, path.speed);
  const pauseDur = 0.7;
  const halfCycle = walkDur + pauseDur;
  const fullCycle = halfCycle * 2;
  const tCycle = ((elapsedTime + path.initialProgress * fullCycle) % fullCycle + fullCycle) % fullCycle;

  let sNorm: number;
  let dirSign: 1 | -1;
  let walking: number;
  if (tCycle < walkDur) {
    const u = tCycle / walkDur;
    // 起步与停步轻微缓动
    sNorm = u * u * (3 - 2 * u);
    dirSign = 1;
    walking = Math.sin(Math.min(1, u * 5) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - u) * 5) * Math.PI * 0.5);
  } else if (tCycle < halfCycle) {
    sNorm = 1;
    dirSign = 1;
    walking = 0;
  } else if (tCycle < halfCycle + walkDur) {
    const u = (tCycle - halfCycle) / walkDur;
    sNorm = 1 - u * u * (3 - 2 * u);
    dirSign = -1;
    walking = Math.sin(Math.min(1, u * 5) * Math.PI * 0.5) * Math.sin(Math.min(1, (1 - u) * 5) * Math.PI * 0.5);
  } else {
    sNorm = 0;
    dirSign = -1;
    walking = 0;
  }

  const targetDist = sNorm * totalLen;
  let acc = 0;
  let segIdx = 0;
  for (let i = 0; i < segLens.length; i++) {
    if (acc + segLens[i] >= targetDist || i === segLens.length - 1) {
      segIdx = i;
      break;
    }
    acc += segLens[i];
  }
  const segLen = Math.max(1e-4, segLens[segIdx]);
  const localT = Math.max(0, Math.min(1, (targetDist - acc) / segLen));
  const a = pts[segIdx];
  const b = pts[segIdx + 1];
  const x = a.x + (b.x - a.x) * localT;
  const z = a.z + (b.z - a.z) * localT;
  const heading = Math.atan2((b.x - a.x) * dirSign, (b.z - a.z) * dirSign);

  return {
    pos: { x, y: path.supportY, z },
    heading,
    stridePhase: elapsedTime * 4.8 + path.phase,
    walking,
  };
}
