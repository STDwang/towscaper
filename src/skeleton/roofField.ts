import { levelTopY } from './constants';
import type { RoofPatch } from './types';

/**
 * 高度场屋面参数（严格遵循 docs/05 第 4.2 节）
 * 纯函数模块，严禁依赖 three，供骨架测试、素模屋面网格与山墙/马头墙顶边采样共用。
 */
/** 名义平均坡度（旧版线性高度场坡度，保留导出以兼容既有引用） */
export const ROOF_SLOPE = 0.75;
/**
 * 反宇凹曲屋面剖面：h(d) = ROOF_EAVE_SLOPE·d + ROOF_CURVE_K·d²
 * 檐口处坡度缓（≈24°），越近屋脊越陡（d = 0.5 处 ≈ 52°），形成江南屋面「上尊而宇卑」的下凹曲线。
 */
export const ROOF_EAVE_SLOPE = 0.45;
export const ROOF_CURVE_K = 0.85;
export const ROOF_MAX_HEIGHT = 0.62;
export const ROOF_FLAT_HEIGHT = 0.25;
export const ROOF_EAVE_OVERHANG = 0.22;
/** 外凸檐角起翘量（飞檐翘角），按二次缓动沿檐线抬升 */
export const ROOF_EAVE_CORNER_LIFT = 0.11;
export const ROOF_THICKNESS = 0.05;

/** 反宇剖面：到檐边水平距离 d → 屋面高度（未封顶） */
export function roofProfile(d: number): number {
  return ROOF_EAVE_SLOPE * d + ROOF_CURVE_K * d * d;
}

/**
 * 二维点到线段的欧氏距离（XZ 平面）
 */
export function distPointToSegment2D(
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
  if (lenSq < 1e-10) {
    return Math.hypot(px - ax, pz - az);
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * abx + (pz - az) * abz) / lenSq));
  const cx = ax + abx * t;
  const cz = az + abz * t;
  return Math.hypot(px - cx, pz - cz);
}

/**
 * 高度场屋面核心函数：返回点 (x, z) 相对于楼层顶面 baseY 的屋面高度 h(p)。
 *
 * 规则（docs/05 第 4.2 节）：
 * - h(p) = min(ROOF_SLOPE * d(p), ROOF_MAX_HEIGHT)
 * - d(p) = p 到最近一条檐边（kind === 'eave'）的水平距离
 * - 若没有任何檐边，返回平顶高度 ROOF_FLAT_HEIGHT (0.25)
 */
export function roofHeightAt(patch: RoofPatch, x: number, z: number): number {
  // J1：P4 露台为平顶铺地，高度恒为 0
  if (patch.pClass === 'P4') {
    return 0;
  }

  const edges = patch.edges;
  if (!edges || edges.length === 0) {
    return ROOF_FLAT_HEIGHT;
  }

  let minDistSq = Infinity;
  let hasEave = false;

  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (e.kind !== 'eave') continue;
    hasEave = true;
    const ax = e.a.x;
    const az = e.a.z;
    const abx = e.b.x - ax;
    const abz = e.b.z - az;
    const lenSq = abx * abx + abz * abz;
    let dx: number;
    let dz: number;
    if (lenSq < 1e-10) {
      dx = x - ax;
      dz = z - az;
    } else {
      let t = ((x - ax) * abx + (z - az) * abz) / lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      dx = x - (ax + abx * t);
      dz = z - (az + abz * t);
    }
    const dSq = dx * dx + dz * dz;
    if (dSq < minDistSq) minDistSq = dSq;
  }

  if (!hasEave) {
    return ROOF_FLAT_HEIGHT;
  }

  const h = roofProfile(Math.sqrt(minDistSq));
  return h < ROOF_MAX_HEIGHT ? h : ROOF_MAX_HEIGHT;
}

/**
 * 返回点 (x, z) 处屋面的世界绝对 Y 高度（baseY + roofHeightAt）。
 */
export function roofWorldYAt(patch: RoofPatch, x: number, z: number): number {
  const baseY = patch.baseY ?? levelTopY(patch.level);
  return baseY + roofHeightAt(patch, x, z);
}
