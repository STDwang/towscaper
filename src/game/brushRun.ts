import { coordKey, hasVoxel, inBounds, type VoxelGrid } from './gridLogic';
import type { IrregularQuadGrid } from './types';

/**
 * 连续批量铺设规划器（移植自 littlecity.io src/ui/length.ts 思路，适配不规则四边形网格）：
 * - 支持笔刷长度 `1..6`：
 *   - 向上叠高（`stack`）：点击已有屋顶时一次连叠 N 层高阁；
 *   - 沿面延展（`line`）：沿当前朝向在不规则网格上走出 N 格临水石台基或联排长街；
 *   - 区域铺开（`area`）：按距起点最近的 BFS 邻域一次铺开片区台基或广场。
 */

export const MAX_BRUSH_LENGTH = 6;
export type BrushGrowthMode = 'line' | 'stack' | 'area';

export interface BrushTarget {
  quadId: number;
  y: number;
}

export function clampBrushLength(length: number): number {
  if (!Number.isFinite(length)) return 1;
  return Math.max(1, Math.min(MAX_BRUSH_LENGTH, Math.round(length)));
}

/**
 * 根据起始落点、朝向向量、笔刷长度与模式，确定性计算一批合法待落格。
 */
export function planVoxelRun(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  start: BrushTarget,
  length: number,
  mode: BrushGrowthMode = 'line',
  dirXZ: { x: number; z: number } = { x: 1, z: 0 },
): BrushTarget[] {
  const wanted = clampBrushLength(length);
  if (!inBounds(grid, start.quadId, start.y)) return [];
  if (wanted === 1) {
    return hasVoxel(voxels, start.quadId, start.y) ? [] : [start];
  }

  const out: BrushTarget[] = [];
  const used = new Set<string>();
  const tryPush = (quadId: number, y: number): boolean => {
    if (!inBounds(grid, quadId, y)) return false;
    const k = coordKey(quadId, y);
    if (used.has(k) || hasVoxel(voxels, quadId, y)) return false;
    used.add(k);
    out.push({ quadId, y });
    return true;
  };

  if (mode === 'stack') {
    for (let i = 0; i < wanted; i++) {
      if (!tryPush(start.quadId, start.y + i)) break;
    }
    return out;
  }

  if (mode === 'area') {
    const origin = grid.quads[start.quadId]?.center;
    if (!origin) return [];
    const visited = new Set<number>([start.quadId]);
    const queue: number[] = [start.quadId];
    while (queue.length > 0 && out.length < wanted) {
      const qid = queue.shift()!;
      tryPush(qid, start.y);
      const q = grid.quads[qid];
      if (!q) continue;
      const nbrs = q.edges
        .map((e) => e.neighborId)
        .filter((id): id is number => id !== null)
        .sort((a, b) => {
          const qa = grid.quads[a]?.center;
          const qb = grid.quads[b]?.center;
          const da = qa ? Math.hypot(qa.x - origin.x, qa.z - origin.z) : Infinity;
          const db = qb ? Math.hypot(qb.x - origin.x, qb.z - origin.z) : Infinity;
          return da - db;
        });
      for (const n of nbrs) {
        if (visited.has(n)) continue;
        visited.add(n);
        queue.push(n);
      }
    }
    return out;
  }

  // mode === 'line'：沿 dirXZ 在不规则网格上连续前进
  const normLen = Math.hypot(dirXZ.x, dirXZ.z) || 1;
  let dirX = dirXZ.x / normLen;
  let dirZ = dirXZ.z / normLen;
  let currentQuad = start.quadId;

  if (!tryPush(currentQuad, start.y)) return out;

  for (let step = 1; step < wanted; step++) {
    const cur = grid.quads[currentQuad];
    if (!cur) break;
    let bestNbr = -1;
    let bestDot = 0.25; // 避免急转弯或折返
    for (const edge of cur.edges) {
      const nbrId = edge.neighborId;
      if (nbrId === null) continue;
      if (used.has(coordKey(nbrId, start.y))) continue;
      if (hasVoxel(voxels, nbrId, start.y)) continue;
      const nq = grid.quads[nbrId];
      if (!nq) continue;
      const dx = nq.center.x - cur.center.x;
      const dz = nq.center.z - cur.center.z;
      const len = Math.hypot(dx, dz) || 1;
      const dot = (dx / len) * dirX + (dz / len) * dirZ;
      if (dot > bestDot) {
        bestDot = dot;
        bestNbr = nbrId;
      }
    }
    if (bestNbr < 0) break;
    const chosen = grid.quads[bestNbr]!;
    const dx = chosen.center.x - cur.center.x;
    const dz = chosen.center.z - cur.center.z;
    const len = Math.hypot(dx, dz) || 1;
    // 平滑沿网格走向小幅自适应偏转，贴合不规则河岸线
    dirX = dirX * 0.65 + (dx / len) * 0.35;
    dirZ = dirZ * 0.65 + (dz / len) * 0.35;
    const dLen = Math.hypot(dirX, dirZ) || 1;
    dirX /= dLen;
    dirZ /= dLen;

    if (!tryPush(bestNbr, start.y)) break;
    currentQuad = bestNbr;
  }

  return out;
}
