import { type VoxelGrid } from '../../game/gridLogic';
import type { IrregularQuadGrid, Vec2 } from '../../game/types';
import { PLINTH_HEIGHT, LAYER_HEIGHT, WALL_THICKNESS } from '../constants';
import type { Feature, Mass, RoofPatch, WallRecord } from '../types';
import { wallEdgeKey } from './walls';

export interface StairEvaluationResult {
  stairFeatures: Feature[];
}

/**
 * 判断两个坐标是否满足L2楼梯条件：
 * - 露台与相邻的台基或另一个露台
 * - 高差恰好一层
 * - 两者之间有一段长度不小于0.9的外墙
 */
function canHaveStair(
  grid: IrregularQuadGrid,
  fromQuadId: number,
  fromLevel: number,
  toQuadId: number,
  toLevel: number,
  wallLength: number,
): boolean {
  // 高差检查
  const levelDiff = Math.abs(fromLevel - toLevel);
  if (levelDiff !== 1) return false;

  // 外墙长度检查
  if (wallLength < 0.9) return false;

  return true;
}

/**
 * 计算两个四边形之间的共享边长度
 */
function getSharedEdgeLength(grid: IrregularQuadGrid, quadA: number, quadB: number): number {
  const quadAEdges = grid.quads[quadA].edges;
  const quadBEdges = grid.quads[quadB].edges;

  for (const edgeA of quadAEdges) {
    if (edgeA.neighborQuad === quadB) {
      // 获取边的两个顶点
      const v1 = grid.vertices[edgeA.vertexA];
      const v2 = grid.vertices[edgeA.vertexB];
      const dx = v2.x - v1.x;
      const dz = v2.z - v1.z;
      return Math.sqrt(dx * dx + dz * dz);
    }
  }
  return 0;
}

/**
 * 判断一个屋顶是否是露台（P4类型）
 */
function isTerrace(roof: RoofPatch): boolean {
  return roof.pClass === 'P4';
}

/**
 * 获取一个四边形对应的台基信息
 */
function isPlinthAtLevel(voxels: VoxelGrid, quadId: number, level: number): boolean {
  for (const voxel of voxels.values()) {
    if (voxel.quadId === quadId && voxel.y === 0) {
      return true; // 有台基
    }
  }
  return false;
}

/**
 * 获取一个四边形对应的露台信息
 */
function findTerraceAtQuad(roofs: RoofPatch[], quadId: number): RoofPatch | null {
  for (const roof of roofs) {
    if (roof.pClass === 'P4' && roof.cellIds.includes(quadId)) {
      return roof;
    }
  }
  return null;
}

/**
 * 规则 L2：层间楼梯
 * 识别符合条件的露台与相邻高差一层的台基/露台之间的楼梯
 */
export function evaluateStairs(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  masses: Mass[],
  roofs: RoofPatch[],
  wallRecordByKey: Map<string, WallRecord>,
  nextFeatureId: () => number,
): StairEvaluationResult {
  const stairFeatures: Feature[] = [];

  // 收集所有露台
  const terraces = roofs.filter(isTerrace);

  // 为每个露台寻找符合条件的相邻位置
  for (const terrace of terraces) {
    // 获取露台所在的体块
    const mass = masses.find(m => m.id === terrace.massId);
    if (!mass) continue;

    // 检查该体块已分配的楼梯数量（同一体块最多两处）
    const existingStairs = stairFeatures.filter(f => f.massId === mass.id);
    if (existingStairs.length >= 2) continue;

    // 获取露台覆盖的所有四边形
    for (const terraceQuadId of terrace.cellIds) {
      // 获取相邻四边形
      const quad = grid.quads[terraceQuadId];
      
      for (const edge of quad.edges) {
        if (edge.neighborQuad === null) continue;

        const neighborQuadId = edge.neighborQuad;
        
        // 检查相邻位置是否满足条件
        let targetLevel: number | null = null;
        let targetType: 'plinths' | 'terrace' | null = null;

        // 检查是否是台基
        if (isPlinthAtLevel(voxels, neighborQuadId, 0)) {
          targetLevel = 0; // 台基在地面层
          targetType = 'plinths';
        } else {
          // 检查是否是其他露台
          const neighborTerrace = findTerraceAtQuad(roofs, neighborQuadId);
          if (neighborTerrace && neighborTerrace.id !== terrace.id) {
            targetLevel = neighborTerrace.level;
            targetType = 'terrace';
          }
        }

        if (targetLevel === null || targetType === null) continue;

        // 计算共享边长度
        const wallLength = getSharedEdgeLength(grid, terraceQuadId, neighborQuadId);
        
        // 检查楼梯条件
        if (canHaveStair(grid, terraceQuadId, terrace.level, neighborQuadId, targetLevel, wallLength)) {
          // 生成楼梯位置（位于共享边的中点）
          const edge = grid.quads[terraceQuadId].edges.find(e => e.neighborQuad === neighborQuadId);
          if (!edge) continue;

          const v1 = grid.vertices[edge.vertexA];
          const v2 = grid.vertices[edge.vertexB];
          
          // 计算中点
          const midX = (v1.x + v2.x) / 2;
          const midZ = (v1.z + v2.z) / 2;
          
          // 确定垂直位置
          const lowerY = Math.min(terrace.level, targetLevel) * LAYER_HEIGHT;
          const upperY = Math.max(terrace.level, targetLevel) * LAYER_HEIGHT;
          const stairY = lowerY + LAYER_HEIGHT / 2;

          // 计算方向（垂直于墙，指向低处）
          const dx = v2.x - v1.x;
          const dz = v2.z - v1.z;
          const dir = { x: -dz, z: dx, y: 0 };
          const dirLen = Math.sqrt(dir.x * dir.x + dir.z * dir.z);
          if (dirLen > 0) {
            dir.x /= dirLen;
            dir.z /= dirLen;
          }

          // 哈希决定是否生成楼梯（同一体块最多两处）
          const hashInput = `${terrace.id}-${neighborQuadId}-${mass.id}`;
          let hash = 0;
          for (let i = 0; i < hashInput.length; i++) {
            hash = ((hash << 5) - hash) + hashInput.charCodeAt(i);
            hash |= 0;
          }
          const hashRatio = (hash & 0x7FFFFFFF) / 0x7FFFFFFF;

          // 同一体块已有一个楼梯时，第二个只有50%概率生成
          if (existingStairs.length === 0 || (existingStairs.length === 1 && hashRatio < 0.5)) {
            stairFeatures.push({
              id: nextFeatureId(),
              kind: 'staircase',
              quadId: terraceQuadId,
              massId: mass.id,
              pos: { x: midX, y: stairY, z: midZ },
              dir: dir,
            });
            break; // 每个露台只生成一处楼梯
          }
        }
      }
    }
  }

  return { stairFeatures };
}