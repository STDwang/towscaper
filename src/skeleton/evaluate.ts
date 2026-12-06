import type { VoxelGrid } from '../game/gridLogic';
import type { IrregularQuadGrid } from '../game/types';
import { evaluateMasses } from './rules/masses';
import { evaluateOpenings } from './rules/openings';
import { evaluatePlinths } from './rules/plinths';
import { evaluateRoofs } from './rules/roofs';
import { evaluateWalls } from './rules/walls';
import type { Anchor, Feature, Skeleton } from './types';

/**
 * 骨架全量求值入口（规则 R1–R11 + R15 攒尖亭基础）：
 * 纯函数确定性求值，严禁引入 three，严禁使用 Math.random()。
 * 同一组 (grid, voxels, seed, revision) 多次求值返回完全深度相等的 Skeleton。
 */
export function evaluateSkeleton(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  seed: number,
  revision = 0,
): Skeleton {
  let featureSeq = 1;
  const nextFeatureId = () => featureSeq++;

  // 1. R1 + R2：第 0 层石台基、临水驳岸、河埠头与空水面
  const { plinths, openWater, dockFeatures, dockAnchors } = evaluatePlinths(
    grid,
    voxels,
    seed,
    nextFeatureId,
  );

  // 2. 体块合并：y >= 1 同色共边/上下连通合并为同一 Mass
  const { masses, cellMassMap } = evaluateMasses(grid, voxels);

  // 3. R3 + R4 + R5：内部打通、外墙朝向分类与做旧标记、分户墙与马头墙
  const { walls, records: wallRecords, recordByKey: wallRecordByKey } = evaluateWalls(
    grid,
    voxels,
    masses,
    cellMassMap,
  );

  // 4. R9 + R10 + R11（含 R15 攒尖亭）：屋面片合并、PCA 屋脊、披檐、山墙、天井与起翘檐角
  const { roofs, roofFeatures, roofAnchors } = evaluateRoofs(
    grid,
    voxels,
    masses,
    wallRecordByKey,
    nextFeatureId,
  );

  // 5. R6 + R7 + R8：外墙开洞（门、铺面、后门、窗、美人靠）
  const { balconyFeatures } = evaluateOpenings(
    voxels,
    wallRecords,
    cellMassMap,
    seed,
    nextFeatureId,
  );

  const features: Feature[] = [...dockFeatures, ...roofFeatures, ...balconyFeatures];
  const anchors: Anchor[] = [...dockAnchors, ...roofAnchors];

  return {
    revision,
    seed,
    masses,
    plinths,
    walls,
    roofs,
    supports: [],
    features,
    anchors,
    openWater,
  };
}
