import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import type { IrregularQuadGrid } from '../../game/types';
import { PLINTH_HEIGHT, levelTopY } from '../constants';
import type { Anchor, Feature, Mass } from '../types';

export interface SpatialFeatureResult {
  features: Feature[];
  anchors: Anchor[];
  /** 已识别为 R17 封闭小池的 quadId 集合（不生成泊船点） */
  pondQuadIds: Set<number>;
  /** 已识别为 R18 天井院的 quadId 集合（已生成种树点） */
  courtyardYardQuadIds: Set<number>;
}

/**
 * 统计每个 quadId 存在的最高房屋楼层（无房屋返回 0）。
 */
function buildBuildingPresenceSet(voxels: VoxelGrid): Set<number> {
  const hasBuilding = new Set<number>();
  for (const voxel of voxels.values()) {
    if (voxel.y >= 1) {
      hasBuilding.add(voxel.quadId);
    }
  }
  return hasBuilding;
}

/**
 * 判断体块是否为 R16「阁」：单格占地且达到 4 层及以上。
 */
export function isTowerMass(mass: Mass): boolean {
  if (mass.cells.length < 4) return false;
  const firstQuad = mass.cells[0].quadId;
  for (let i = 1; i < mass.cells.length; i++) {
    if (mass.cells[i].quadId !== firstQuad) return false;
  }
  return true;
}

/**
 * 规则 R16、R17、R18：
 * - R16（阁）：体块只占一个格子且达到 4 层 → Feature(kind: 'tower')；
 * - R17（池）：一格空水面（无台基且无房屋），四邻皆有台基或房屋 → Feature(kind: 'pond')；
 * - R18（天井院）：一格台基上方无房屋，四邻皆有房屋 → Feature(kind: 'courtyard_yard') + Anchor(kind: 'tree_spot')。
 */
export function evaluateSpatialFeatures(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  masses: Mass[],
  nextFeatureId: () => number,
): SpatialFeatureResult {
  const features: Feature[] = [];
  const anchors: Anchor[] = [];
  const pondQuadIds = new Set<number>();
  const courtyardYardQuadIds = new Set<number>();

  const hasBuilding = buildBuildingPresenceSet(voxels);

  // R16：单格达 4 层 → 阁
  for (const mass of masses) {
    if (!isTowerMass(mass)) continue;
    const quadId = mass.cells[0].quadId;
    const topLevel = mass.cells[mass.cells.length - 1].y;
    const quad = grid.quads[quadId];
    features.push({
      id: nextFeatureId(),
      kind: 'tower',
      quadId,
      massId: mass.id,
      pos: { x: quad.center.x, y: levelTopY(topLevel), z: quad.center.z },
      dir: { x: 0, y: 1, z: 0 },
    });
  }

  // R17 与 R18：按 quadId 升序扫描全网格
  for (let quadId = 0; quadId < grid.quads.length; quadId++) {
    const quad = grid.quads[quadId];
    const hasPlinth = voxels.has(coordKey(quadId, 0));
    const hasHouse = hasBuilding.has(quadId);

    // 若本格已有房屋体素，既不是空水面池也不是空台基天井院
    if (hasHouse) continue;

    if (!hasPlinth) {
      // R17：一格空水面，四邻皆有台基或房屋
      const allSurrounded = quad.edges.every(
        (e) =>
          e.neighborId !== null &&
          (voxels.has(coordKey(e.neighborId, 0)) || hasBuilding.has(e.neighborId)),
      );
      if (allSurrounded) {
        pondQuadIds.add(quadId);
        features.push({
          id: nextFeatureId(),
          kind: 'pond',
          quadId,
          massId: null,
          pos: { x: quad.center.x, y: 0, z: quad.center.z },
          dir: { x: 0, y: 1, z: 0 },
        });
      }
    } else {
      // R18：一格台基上方为空，四邻皆有房屋
      const allHouses = quad.edges.every(
        (e) => e.neighborId !== null && hasBuilding.has(e.neighborId),
      );
      if (allHouses) {
        courtyardYardQuadIds.add(quadId);
        const pos = { x: quad.center.x, y: PLINTH_HEIGHT, z: quad.center.z };
        features.push({
          id: nextFeatureId(),
          kind: 'courtyard_yard',
          quadId,
          massId: null,
          pos,
          dir: { x: 0, y: 1, z: 0 },
        });
        anchors.push({
          kind: 'tree_spot',
          pos,
          dir: { x: 0, y: 1, z: 0 },
          massId: null,
        });
      }
    }
  }

  return {
    features,
    anchors,
    pondQuadIds,
    courtyardYardQuadIds,
  };
}
