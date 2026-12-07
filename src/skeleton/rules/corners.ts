import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import type { IrregularQuadGrid } from '../../game/types';
import { PLINTH_HEIGHT, levelBottomY } from '../constants';
import type { CornerJoint, CornerVClass } from '../types';

/**
 * 构建每个网格顶点周围按逆时针（atan2）排好序的邻接格子列表。
 */
export function buildVertexQuadRings(grid: IrregularQuadGrid): Map<number, number[]> {
  const rings = new Map<number, number[]>();
  for (let qid = 0; qid < grid.quads.length; qid++) {
    const q = grid.quads[qid];
    for (let i = 0; i < 4; i++) {
      const vid = q.vertIndices[i];
      let list = rings.get(vid);
      if (!list) {
        list = [];
        rings.set(vid, list);
      }
      list.push(qid);
    }
  }

  for (const [vid, qids] of rings) {
    if (qids.length <= 1) continue;
    // 取该顶点坐标（从首个邻接格读取）
    const q0 = grid.quads[qids[0]];
    const idx0 = q0.vertIndices.indexOf(vid);
    const vx = q0.verts[idx0].x;
    const vz = q0.verts[idx0].z;
    qids.sort((a, b) => {
      const qa = grid.quads[a];
      const qb = grid.quads[b];
      const angA = Math.atan2(qa.center.z - vz, qa.center.x - vx);
      const angB = Math.atan2(qb.center.z - vz, qb.center.x - vx);
      return angA - angB;
    });
  }

  return rings;
}

/**
 * 统计环绕某角点的一圈格子在 level 层的连续占用段数（circular runs）与占用格数。
 * - runs >= 2 即为 V5（两栋建筑只在一个角点相触）。
 */
export function countCornerOccupiedRuns(
  ring: number[],
  voxels: VoxelGrid,
  level: number,
): { occCount: number; runs: number } {
  const n = ring.length;
  if (n === 0) return { occCount: 0, runs: 0 };

  let occCount = 0;
  const occ: boolean[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const has = voxels.has(coordKey(ring[i], level));
    occ[i] = has;
    if (has) occCount++;
  }

  if (occCount === 0) return { occCount: 0, runs: 0 };
  if (occCount === n) return { occCount: n, runs: 1 };

  let runs = 0;
  for (let i = 0; i < n; i++) {
    const prev = occ[(i - 1 + n) % n];
    if (occ[i] && !prev) runs++;
  }
  return { occCount, runs };
}

/**
 * 判断指定角点在指定楼层是否为 V5（两栋只碰一个角）。
 * 供 walls.ts 在生成外墙端点时对双方各自向本格中心后退 0.08，消除重合墙角（红线 Z3）。
 */
export function isV5Corner(
  rings: Map<number, number[]>,
  voxels: VoxelGrid,
  vertexId: number,
  level: number,
): boolean {
  const ring = rings.get(vertexId);
  if (!ring || ring.length < 4) return false;
  const { runs } = countCornerOccupiedRuns(ring, voxels, level);
  return runs >= 2;
}

/**
 * J3：按 docs/06 第 4.5 节对每个活跃角点与楼层分类 V1–V8：
 * - V1：一圈全空或全满
 * - V2：占用连成 1 段且占不到半圈（凸角）
 * - V3：占用连成 1 段且超过半圈（凹角）
 * - V4：占用连成 1 段且恰好半圈（平接）
 * - V5：占用分成 2 段及以上（两栋只碰一个角）
 * - V8：占用连成 1 段但分属两个不同体块
 */
export function evaluateCorners(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  cellMassMap: Map<string, number>,
  existingRings?: Map<number, number[]>,
): CornerJoint[] {
  const rings = existingRings ?? buildVertexQuadRings(grid);

  // 收集所有活跃的 (vertexId, level) 对（覆盖 y >= 1 房屋层；若全岛无房屋则覆盖 y = 0 台基层）
  const activeLevelsByVertex = new Map<number, Set<number>>();
  let hasAnyBuilding = false;
  for (const v of voxels.values()) {
    if (v.y >= 1) {
      hasAnyBuilding = true;
      const q = grid.quads[v.quadId];
      for (let i = 0; i < 4; i++) {
        const vid = q.vertIndices[i];
        let set = activeLevelsByVertex.get(vid);
        if (!set) {
          set = new Set<number>();
          activeLevelsByVertex.set(vid, set);
        }
        set.add(v.y);
      }
    }
  }

  if (!hasAnyBuilding) {
    for (const v of voxels.values()) {
      if (v.y === 0) {
        const q = grid.quads[v.quadId];
        for (let i = 0; i < 4; i++) {
          const vid = q.vertIndices[i];
          let set = activeLevelsByVertex.get(vid);
          if (!set) {
            set = new Set<number>();
            activeLevelsByVertex.set(vid, set);
          }
          set.add(0);
        }
      }
    }
  }

  const sortedVids = Array.from(activeLevelsByVertex.keys()).sort((a, b) => a - b);
  const corners: CornerJoint[] = [];

  for (const vid of sortedVids) {
    const ring = rings.get(vid);
    if (!ring || ring.length === 0) continue;
    const q0 = grid.quads[ring[0]];
    const idx0 = q0.vertIndices.indexOf(vid);
    const vx = q0.verts[idx0].x;
    const vz = q0.verts[idx0].z;

    const levels = Array.from(activeLevelsByVertex.get(vid)!).sort((a, b) => a - b);
    for (const level of levels) {
      const { occCount, runs } = countCornerOccupiedRuns(ring, voxels, level);
      const total = ring.length;

      const massIdSet = new Set<number>();
      if (level >= 1) {
        for (const qid of ring) {
          const mid = cellMassMap.get(coordKey(qid, level));
          if (mid !== undefined) massIdSet.add(mid);
        }
      }
      const massIds = Array.from(massIdSet).sort((a, b) => a - b);

      let vClass: CornerVClass;
      if (occCount === 0 || occCount === total) {
        vClass = 'V1';
      } else if (runs >= 2) {
        vClass = 'V5';
      } else if (massIds.length >= 2) {
        vClass = 'V8';
      } else if (occCount * 2 < total) {
        vClass = 'V2';
      } else if (occCount * 2 > total) {
        vClass = 'V3';
      } else {
        vClass = 'V4';
      }

      corners.push({
        vertexId: vid,
        level,
        pos: {
          x: vx,
          y: level === 0 ? PLINTH_HEIGHT : levelBottomY(level),
          z: vz,
        },
        vClass,
        massIds,
      });
    }
  }

  return corners;
}
