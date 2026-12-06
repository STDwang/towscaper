import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import { quadEdgeOutwardNormal } from '../../game/quadGrid';
import type { IrregularQuadGrid } from '../../game/types';
import { LAYER_HEIGHT, levelBottomY } from '../constants';
import type { Mass, Vec3, WallSegment } from '../types';

export interface WallRecord {
  segment: WallSegment;
  quadId: number;
  edgeIdx: number;
  neighborId: number | null;
}

export interface WallEvaluationResult {
  walls: WallSegment[];
  records: WallRecord[];
  /** 按 `"quadId,level,edgeIdx"` 索引墙段记录，供 R10 山墙与 R6–R8 开洞使用 */
  recordByKey: Map<string, WallRecord>;
}

export function wallEdgeKey(quadId: number, level: number, edgeIdx: number): string {
  return `${quadId},${level},${edgeIdx}`;
}

/**
 * 判断外墙外侧朝向分类（R4）：
 * - roof：邻格存在更低楼层（1 <= ly < level）的房屋屋顶；
 * - street：邻格有第 0 层石台基；
 * - water：邻格为空水面，且本侧位于 1 层坐落台基/临水，或下方有同体块支撑墙；
 * - air：邻格为空且本侧下方悬空。
 */
function classifyExteriorFacing(
  voxels: VoxelGrid,
  quadId: number,
  neighborId: number | null,
  level: number,
): WallSegment['facing'] {
  if (neighborId !== null) {
    for (let ly = level - 1; ly >= 1; ly--) {
      if (voxels.has(coordKey(neighborId, ly))) {
        return 'roof';
      }
    }
    if (voxels.has(coordKey(neighborId, 0))) {
      return 'street';
    }
  }

  // 外侧无房屋也无台基：若本侧下方有台基或房屋支撑，则为临水外墙；否则为悬空临空外墙
  if (voxels.has(coordKey(quadId, level - 1))) {
    return 'water';
  }
  return 'air';
}

/**
 * 规则 R3、R4、R5：
 * - R3：同层邻格属于同一体块时内部打通，不生成墙。
 * - R4：同层邻格为空时生成外墙段，按外侧分类（water / street / roof / air），
 *       并填写 underEave（本层上方为空受屋檐遮挡）与 touchesGround（1 层坐落于石台基上）。
 * - R5：同层邻格属于另一体块时生成分户墙（按 quadId < neighborId 去重避免重叠），
 *       两侧屋面同高（双方上方均为空）时标记 horseHeadTop = true（马头墙）。
 */
export function evaluateWalls(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  masses: Mass[],
  cellMassMap: Map<string, number>,
): WallEvaluationResult {
  const walls: WallSegment[] = [];
  const records: WallRecord[] = [];
  const recordByKey = new Map<string, WallRecord>();

  let nextWallId = 1;

  for (const mass of masses) {
    for (const cell of mass.cells) {
      const { quadId, y: level } = cell;
      const quad = grid.quads[quadId];
      const baseY = levelBottomY(level);
      const hasAbove = voxels.has(coordKey(quadId, level + 1));
      const hasGroundBelow = level === 1 && voxels.has(coordKey(quadId, 0));

      for (let edgeIdx = 0; edgeIdx < 4; edgeIdx++) {
        const edge = quad.edges[edgeIdx];
        const neighborId = edge.neighborId;
        const nbrMassId =
          neighborId !== null ? cellMassMap.get(coordKey(neighborId, level)) : undefined;

        // R3：同层同体块内部打通，不生墙
        if (nbrMassId === mass.id) {
          continue;
        }

        const vA = quad.verts[edgeIdx];
        const vB = quad.verts[(edgeIdx + 1) % 4];
        const n = quadEdgeOutwardNormal(quad, edgeIdx);

        const a: Vec3 = { x: vA.x, y: baseY, z: vA.z };
        const b: Vec3 = { x: vB.x, y: baseY, z: vB.z };
        const outward: Vec3 = { x: n.x, y: 0, z: n.z };

        // R5：同层邻格属于另一体块 -> 分户墙
        if (nbrMassId !== undefined && neighborId !== null) {
          // 去重：同一条公共边只生成一面分户墙，归属于 quadId 较小的一侧
          if (quadId > neighborId) {
            continue;
          }
          const nbrHasAbove = voxels.has(coordKey(neighborId, level + 1));
          const horseHeadTop = !hasAbove && !nbrHasAbove;

          const segment: WallSegment = {
            id: nextWallId++,
            massId: mass.id,
            level,
            a,
            b,
            height: LAYER_HEIGHT,
            outward,
            kind: 'party',
            facing: 'air',
            opening: 'none',
            underEave: !hasAbove || !nbrHasAbove,
            touchesGround: hasGroundBelow,
            horseHeadTop,
          };

          const rec: WallRecord = { segment, quadId, edgeIdx, neighborId };
          walls.push(segment);
          records.push(rec);
          recordByKey.set(wallEdgeKey(quadId, level, edgeIdx), rec);
          continue;
        }

        // R4：同层邻格为空 -> 外墙段
        const facing = classifyExteriorFacing(voxels, quadId, neighborId, level);
        const segment: WallSegment = {
          id: nextWallId++,
          massId: mass.id,
          level,
          a,
          b,
          height: LAYER_HEIGHT,
          outward,
          kind: 'exterior',
          facing,
          opening: 'none',
          underEave: !hasAbove,
          touchesGround: hasGroundBelow,
        };

        const rec: WallRecord = { segment, quadId, edgeIdx, neighborId };
        walls.push(segment);
        records.push(rec);
        recordByKey.set(wallEdgeKey(quadId, level, edgeIdx), rec);
      }
    }
  }

  return {
    walls,
    records,
    recordByKey,
  };
}
