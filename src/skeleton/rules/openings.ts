import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import { hashFloat } from '../hash';
import type { Feature, Vec3 } from '../types';
import { wallEdgeKey, type WallRecord } from './walls';

export interface OpeningEvaluationResult {
  balconyFeatures: Feature[];
}

/**
 * 规则 R6、R7、R8（外墙开洞）：
 * - 仅对 kind === 'exterior' 的外墙段分配开洞；party（分户墙）与 gable（山墙）保持 opening = 'none'。
 * - J1 T8：面向 P4 露台的高墙段强制开一扇门（opening = 'door'），保证露台可达。
 * - R6：1 层且临街（facing === 'street'）-> 按哈希生成 door / shopfront / window。
 * - R7：1 层且临水（facing === 'water'）-> 按哈希生成 backdoor / window。
 * - R8：2 层及以上 -> 默认 window；若临水且下方同位置为同体块外墙，按哈希生成 balcony（美人靠）并产出 Feature。
 */
export function evaluateOpenings(
  voxels: VoxelGrid,
  wallRecords: WallRecord[],
  cellMassMap: Map<string, number>,
  seed: number,
  nextFeatureId: () => number,
  terraceDoorWallKeys?: Set<string>,
): OpeningEvaluationResult {
  const balconyFeatures: Feature[] = [];

  for (const rec of wallRecords) {
    const { segment, quadId, edgeIdx, neighborId } = rec;
    if (segment.kind !== 'exterior') {
      segment.opening = 'none';
      continue;
    }

    const level = segment.level;
    // J1 T8：P4 露台靠墙的高墙段开一扇门通往露台
    if (terraceDoorWallKeys && terraceDoorWallKeys.has(wallEdgeKey(quadId, level, edgeIdx))) {
      segment.opening = 'door';
      continue;
    }
    // B3：同一面墙上下层窗对齐（按与 level 无关的水平墙位哈希取 70% 开窗密度，docs/05 4.5）
    const alignedWindowVisible = hashFloat(quadId, 0, seed, 500 + edgeIdx) < 0.7;

    // R6：1 层临街
    if (level === 1 && segment.facing === 'street') {
      const r = hashFloat(quadId, level, seed, 200 + edgeIdx);
      if (r < 0.25) {
        segment.opening = 'door';
      } else if (r < 0.45) {
        segment.opening = 'shopfront';
      } else {
        segment.opening = 'window';
        segment.windowVisible = alignedWindowVisible;
      }
      continue;
    }

    // R7：1 层临水
    if (level === 1 && segment.facing === 'water') {
      const r = hashFloat(quadId, level, seed, 300 + edgeIdx);
      if (r < 0.25) {
        segment.opening = 'backdoor';
      } else {
        segment.opening = 'window';
        segment.windowVisible = alignedWindowVisible;
      }
      continue;
    }

    // R8：2 层及以上
    if (level >= 2) {
      if (segment.facing === 'water') {
        const lowerMassId = cellMassMap.get(coordKey(quadId, level - 1));
        const lowerIsSameMass = lowerMassId === segment.massId;
        const lowerNeighborEmpty =
          neighborId === null || !voxels.has(coordKey(neighborId, level - 1));

        if (lowerIsSameMass && lowerNeighborEmpty) {
          const r = hashFloat(quadId, level, seed, 400 + edgeIdx);
          if (r < 0.35) {
            segment.opening = 'balcony';
            const pos: Vec3 = {
              x: (segment.a.x + segment.b.x) * 0.5,
              y: segment.a.y,
              z: (segment.a.z + segment.b.z) * 0.5,
            };
            balconyFeatures.push({
              id: nextFeatureId(),
              kind: 'balcony',
              quadId,
              massId: segment.massId,
              pos,
              dir: { ...segment.outward },
            });
            continue;
          }
        }
      }

      segment.opening = 'window';
      segment.windowVisible = alignedWindowVisible;
      continue;
    }

    // 1 层临屋面或临空（极少见）：默认开窗
    segment.opening = 'window';
    segment.windowVisible = alignedWindowVisible;
  }

  return { balconyFeatures };
}
