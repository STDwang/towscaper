import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import type { IrregularQuadGrid, VoxelData } from '../../game/types';
import { levelBottomY, levelTopY } from '../constants';
import type { Mass, Vec3 } from '../types';

export interface MassEvaluationResult {
  masses: Mass[];
  /** `"quadId,y" -> massId` 索引表 */
  cellMassMap: Map<string, number>;
  /** `massId -> Mass` 索引表 */
  massById: Map<number, Mass>;
}

/**
 * 体块合并规则（docs/03 第 5.1 节）：
 * - 仅处理 y >= 1 的房屋体素，第 0 层台基不参与体块。
 * - 颜色（palette）相同、且同层共边或上下相叠的房屋体素合并为同一 Mass。
 * - 遍历与分量内排序全部采用确定性升序，保证多次求值结果完全一致。
 */
export function evaluateMasses(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
): MassEvaluationResult {
  const buildingVoxels: VoxelData[] = [];
  for (const voxel of voxels.values()) {
    if (voxel.y >= 1 && voxel.quadId >= 0 && voxel.quadId < grid.quads.length) {
      buildingVoxels.push(voxel);
    }
  }

  // 确定性排序：先按 quadId，再按 y
  buildingVoxels.sort((a, b) => (a.quadId !== b.quadId ? a.quadId - b.quadId : a.y - b.y));

  const masses: Mass[] = [];
  const cellMassMap = new Map<string, number>();
  const massById = new Map<number, Mass>();
  const visited = new Set<string>();

  let nextMassId = 1;

  for (const start of buildingVoxels) {
    const startKey = coordKey(start.quadId, start.y);
    if (visited.has(startKey)) continue;

    const massId = nextMassId++;
    const palette = start.palette;
    const queue: VoxelData[] = [start];
    visited.add(startKey);

    const cells: Array<{ quadId: number; y: number }> = [];
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    let lastEditedAt = start.placedAt;

    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const curKey = coordKey(cur.quadId, cur.y);
      cellMassMap.set(curKey, massId);
      cells.push({ quadId: cur.quadId, y: cur.y });
      if (cur.placedAt > lastEditedAt) {
        lastEditedAt = cur.placedAt;
      }

      const quad = grid.quads[cur.quadId];
      const yBot = levelBottomY(cur.y);
      const yTop = levelTopY(cur.y);
      if (yBot < minY) minY = yBot;
      if (yTop > maxY) maxY = yTop;
      for (let i = 0; i < 4; i++) {
        const v = quad.verts[i];
        if (v.x < minX) minX = v.x;
        if (v.x > maxX) maxX = v.x;
        if (v.z < minZ) minZ = v.z;
        if (v.z > maxZ) maxZ = v.z;
      }

      // 1. 同层共边邻格
      for (let ei = 0; ei < 4; ei++) {
        const nid = quad.edges[ei].neighborId;
        if (nid === null) continue;
        const nKey = coordKey(nid, cur.y);
        if (visited.has(nKey)) continue;
        const nVoxel = voxels.get(nKey);
        if (nVoxel && nVoxel.palette === palette) {
          visited.add(nKey);
          queue.push(nVoxel);
        }
      }

      // 2. 上下相叠邻格（仅 y >= 1）
      for (const dy of [-1, 1]) {
        const ny = cur.y + dy;
        if (ny < 1) continue;
        const nKey = coordKey(cur.quadId, ny);
        if (visited.has(nKey)) continue;
        const nVoxel = voxels.get(nKey);
        if (nVoxel && nVoxel.palette === palette) {
          visited.add(nKey);
          queue.push(nVoxel);
        }
      }
    }

    // 确定性排序分量内格子：先按 y，再按 quadId
    cells.sort((a, b) => (a.y !== b.y ? a.y - b.y : a.quadId - b.quadId));

    const bounds: { min: Vec3; max: Vec3 } = {
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
    };

    const mass: Mass = {
      id: massId,
      palette,
      cells,
      bounds,
      lastEditedAt,
    };

    masses.push(mass);
    massById.set(massId, mass);
  }

  return {
    masses,
    cellMassMap,
    massById,
  };
}
