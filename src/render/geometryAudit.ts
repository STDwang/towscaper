/**
 * 自动化几何共面检测（Z-fighting）与墨线帧间闪烁评分工具
 * （移植自 littlecity.io src/render/testing/coplanar-scan.ts + flicker.ts，纯 Node 可测，直接增强 art_gate）：
 * 1) `scanCoplanarTriangles`：用 2D 分离轴定理（SAT）+ Sutherland-Hodgman 多边形裁剪，精确找出同面重叠三角形；
 * 2) `scoreTemporalFlicker`：在平滑旋转的连续三帧灰度图上量化 `blink` / `pop` / `area` 闪烁千分比。
 */

export type Vec3Tuple = readonly [number, number, number];

export interface CoplanarOverlap {
  triAIndex: number;
  triBIndex: number;
  sharedArea: number;
  minTriArea: number;
  normal: Vec3Tuple;
  center: Vec3Tuple;
}

interface ProjectedTri {
  index: number;
  normal: Vec3Tuple;
  planeD: number;
  area: number;
  proj: [number, number][];
  center: Vec3Tuple;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

function dropDominantAxis(v: Vec3Tuple, axis: 0 | 1 | 2): [number, number] {
  if (axis === 0) return [v[1], v[2]];
  if (axis === 1) return [v[0], v[2]];
  return [v[0], v[1]];
}

function dominantAxis(n: Vec3Tuple): 0 | 1 | 2 {
  const ax = Math.abs(n[0]);
  const ay = Math.abs(n[1]);
  const az = Math.abs(n[2]);
  if (ax >= ay && ax >= az) return 0;
  if (ay >= az) return 1;
  return 2;
}

function satOverlap2D(a: readonly [number, number][], b: readonly [number, number][], eps: number): boolean {
  for (const tri of [a, b]) {
    for (let i = 0; i < 3; i++) {
      const p = tri[i]!;
      const q = tri[(i + 1) % 3]!;
      const ax = -(q[1] - p[1]);
      const ay = q[0] - p[0];
      const len = Math.hypot(ax, ay);
      if (len < 1e-8) continue;
      let aMin = Infinity;
      let aMax = -Infinity;
      let bMin = Infinity;
      let bMax = -Infinity;
      for (let k = 0; k < 3; k++) {
        const pa = (a[k]![0] * ax + a[k]![1] * ay) / len;
        const pb = (b[k]![0] * ax + b[k]![1] * ay) / len;
        if (pa < aMin) aMin = pa;
        if (pa > aMax) aMax = pa;
        if (pb < bMin) bMin = pb;
        if (pb > bMax) bMax = pb;
      }
      if (Math.min(aMax, bMax) - Math.max(aMin, bMin) < eps) {
        return false;
      }
    }
  }
  return true;
}

function clipTriangleSharedArea2D(
  subject: readonly [number, number][],
  clipper: readonly [number, number][],
): number {
  const signedArea = (t: readonly [number, number][]) =>
    (t[1]![0] - t[0]![0]) * (t[2]![1] - t[0]![1]) -
    (t[2]![0] - t[0]![0]) * (t[1]![1] - t[0]![1]);
  const clipPoly: [number, number][] =
    signedArea(clipper) >= 0
      ? [clipper[0]!, clipper[1]!, clipper[2]!]
      : [clipper[0]!, clipper[2]!, clipper[1]!];

  let poly: [number, number][] = [subject[0]!, subject[1]!, subject[2]!];

  for (let i = 0; i < 3 && poly.length > 0; i++) {
    const p = clipPoly[i]!;
    const q = clipPoly[(i + 1) % 3]!;
    const side = (v: [number, number]) => (q[0] - p[0]) * (v[1] - p[1]) - (q[1] - p[1]) * (v[0] - p[0]);

    const next: [number, number][] = [];
    for (let j = 0; j < poly.length; j++) {
      const curr = poly[j]!;
      const prev = poly[(j + poly.length - 1) % poly.length]!;
      const sCurr = side(curr);
      const sPrev = side(prev);
      const currIn = sCurr >= -1e-9;
      const prevIn = sPrev >= -1e-9;
      if (currIn !== prevIn) {
        const denom = sPrev - sCurr;
        const t = Math.abs(denom) > 1e-12 ? sPrev / denom : 0.5;
        next.push([prev[0] + (curr[0] - prev[0]) * t, prev[1] + (curr[1] - prev[1]) * t]);
      }
      if (currIn) next.push(curr);
    }
    poly = next;
  }

  if (poly.length < 3) return 0;
  let area2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area2) * 0.5;
}

/**
 * 扫描网格中的共面重叠三角形（Z-fighting 检测）。
 */
export function scanCoplanarTriangles(
  positions: ArrayLike<number>,
  indices?: ArrayLike<number> | null,
  options?: {
    planeEps?: number;
    normalDotMin?: number;
    minSharedArea?: number;
    maxReports?: number;
  },
): CoplanarOverlap[] {
  const planeEps = options?.planeEps ?? 0.004;
  const normalDotMin = options?.normalDotMin ?? 0.996;
  const minSharedArea = options?.minSharedArea ?? 0.0015;
  const maxReports = options?.maxReports ?? 64;

  const triCount = indices ? Math.floor(indices.length / 3) : Math.floor(positions.length / 9);
  const tris: ProjectedTri[] = [];

  for (let t = 0; t < triCount; t++) {
    const i0 = indices ? indices[t * 3]! : t * 3;
    const i1 = indices ? indices[t * 3 + 1]! : t * 3 + 1;
    const i2 = indices ? indices[t * 3 + 2]! : t * 3 + 2;

    const a: Vec3Tuple = [positions[i0 * 3]!, positions[i0 * 3 + 1]!, positions[i0 * 3 + 2]!];
    const b: Vec3Tuple = [positions[i1 * 3]!, positions[i1 * 3 + 1]!, positions[i1 * 3 + 2]!];
    const c: Vec3Tuple = [positions[i2 * 3]!, positions[i2 * 3 + 1]!, positions[i2 * 3 + 2]!];

    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];

    let nx = aby * acz - abz * acy;
    let ny = abz * acx - abx * acz;
    let nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    const area = len * 0.5;
    if (area < minSharedArea * 0.5) continue;

    nx /= len;
    ny /= len;
    nz /= len;

    // 规范化法线方向（使反向共面也能被同一个桶捕获）
    if (nx < -1e-5 || (Math.abs(nx) <= 1e-5 && (ny < -1e-5 || (Math.abs(ny) <= 1e-5 && nz < 0)))) {
      nx = -nx;
      ny = -ny;
      nz = -nz;
    }

    const normal: Vec3Tuple = [nx, ny, nz];
    const planeD = nx * a[0] + ny * a[1] + nz * a[2];
    const axis = dominantAxis(normal);

    tris.push({
      index: t,
      normal,
      planeD,
      area,
      proj: [dropDominantAxis(a, axis), dropDominantAxis(b, axis), dropDominantAxis(c, axis)],
      center: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3],
      minX: Math.min(a[0], b[0], c[0]),
      maxX: Math.max(a[0], b[0], c[0]),
      minY: Math.min(a[1], b[1], c[1]),
      maxY: Math.max(a[1], b[1], c[1]),
      minZ: Math.min(a[2], b[2], c[2]),
      maxZ: Math.max(a[2], b[2], c[2]),
    });
  }

  // 按平面常量排序，窗口滑窗比对，复杂度接近 O(N log N)
  tris.sort((p, q) => p.planeD - q.planeD);
  const overlaps: CoplanarOverlap[] = [];

  for (let i = 0; i < tris.length && overlaps.length < maxReports; i++) {
    const a = tris[i]!;
    for (let j = i + 1; j < tris.length && overlaps.length < maxReports; j++) {
      const b = tris[j]!;
      if (b.planeD - a.planeD > planeEps) break;

      const dot =
        a.normal[0] * b.normal[0] + a.normal[1] * b.normal[1] + a.normal[2] * b.normal[2];
      if (dot < normalDotMin) continue;

      if (
        a.maxX + planeEps < b.minX ||
        b.maxX + planeEps < a.minX ||
        a.maxY + planeEps < b.minY ||
        b.maxY + planeEps < a.minY ||
        a.maxZ + planeEps < b.minZ ||
        b.maxZ + planeEps < a.minZ
      ) {
        continue;
      }

      if (!satOverlap2D(a.proj, b.proj, 1e-4)) continue;
      const projScale = Math.max(Math.abs(a.normal[dominantAxis(a.normal)]), 1e-4);
      const sharedArea = clipTriangleSharedArea2D(a.proj, b.proj) / projScale;
      if (sharedArea >= minSharedArea) {
        overlaps.push({
          triAIndex: a.index,
          triBIndex: b.index,
          sharedArea,
          minTriArea: Math.min(a.area, b.area),
          normal: a.normal,
          center: [
            (a.center[0] + b.center[0]) * 0.5,
            (a.center[1] + b.center[1]) * 0.5,
            (a.center[2] + b.center[2]) * 0.5,
          ],
        });
      }
    }
  }

  return overlaps;
}

export interface FlickerMetrics {
  /** 单帧闪灭像素千分比（‰） */
  blinkPerMille: number;
  /** 相邻帧超出 3x3 邻域突变的像素千分比（‰） */
  popPerMille: number;
  /** 16x16 块平均亮度突变千分比（‰） */
  areaPerMille: number;
}

/**
 * 量化微步长镜头运动中连续三帧灰度图的闪烁指标（blink / pop / area，单位：‰）。
 */
export function scoreTemporalFlicker(
  prevLuma: ArrayLike<number>,
  currLuma: ArrayLike<number>,
  nextLuma: ArrayLike<number>,
  width: number,
  height: number,
  options?: { pixelThreshold?: number; areaThreshold?: number; blockSize?: number },
): FlickerMetrics {
  const threshold = options?.pixelThreshold ?? 36;
  const areaThreshold = options?.areaThreshold ?? 10;
  const blockSize = options?.blockSize ?? 16;
  const margin = 2;

  if (width <= margin * 2 + 1 || height <= margin * 2 + 1) {
    return { blinkPerMille: 0, popPerMille: 0, areaPerMille: 0 };
  }

  let tested = 0;
  let blinks = 0;
  let pops = 0;

  for (let y = margin; y < height - margin; y++) {
    for (let x = margin; x < width - margin; x++) {
      const idx = y * width + x;
      const c = currLuma[idx]!;
      let prevMin = 255;
      let prevMax = 0;
      let nextMin = 255;
      let nextMax = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          const p = prevLuma[row + x + dx]!;
          const n = nextLuma[row + x + dx]!;
          if (p < prevMin) prevMin = p;
          if (p > prevMax) prevMax = p;
          if (n < nextMin) nextMin = n;
          if (n > nextMax) nextMax = n;
        }
      }
      const prevDiff = c < prevMin ? prevMin - c : c > prevMax ? c - prevMax : 0;
      const nextDiff = c < nextMin ? nextMin - c : c > nextMax ? c - nextMax : 0;
      tested++;
      if (prevDiff > threshold) {
        pops++;
        if (nextDiff > threshold) {
          blinks++;
        }
      }
    }
  }

  let blocksTested = 0;
  let blocksJumped = 0;
  for (let by = margin; by + blockSize <= height - margin; by += blockSize) {
    for (let bx = margin; bx + blockSize <= width - margin; bx += blockSize) {
      let sumPrev = 0;
      let sumCurr = 0;
      const n = blockSize * blockSize;
      for (let dy = 0; dy < blockSize; dy++) {
        const row = (by + dy) * width + bx;
        for (let dx = 0; dx < blockSize; dx++) {
          sumPrev += prevLuma[row + dx]!;
          sumCurr += currLuma[row + dx]!;
        }
      }
      blocksTested++;
      if (Math.abs(sumCurr - sumPrev) / n > areaThreshold) {
        blocksJumped++;
      }
    }
  }

  return {
    blinkPerMille: tested > 0 ? (blinks / tested) * 1000 : 0,
    popPerMille: tested > 0 ? (pops / tested) * 1000 : 0,
    areaPerMille: blocksTested > 0 ? (blocksJumped / blocksTested) * 1000 : 0,
  };
}
