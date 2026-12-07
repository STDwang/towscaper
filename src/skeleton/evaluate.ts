import type { VoxelGrid } from '../game/gridLogic';
import type { IrregularQuadGrid } from '../game/types';
import { evaluateAnchors } from './rules/anchors';
import { buildVertexQuadRings, evaluateCorners } from './rules/corners';
import { evaluateSpatialFeatures } from './rules/features';
import { evaluateMasses } from './rules/masses';
import { evaluateOpenings } from './rules/openings';
import { evaluatePlinths } from './rules/plinths';
import { evaluateRoofs } from './rules/roofs';
import { evaluateStairs } from './rules/stairs';
import { evaluateSupports } from './rules/supports';
import { evaluateWalls } from './rules/walls';
import type { Anchor, Feature, Skeleton } from './types';

/**
 * 骨架全量求值入口（完整覆盖规则 R1–R19 与全部 6 类挂点）：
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

  // 3. R3 + R4 + R5（含 J2 W1–W8 水平缝与 J3 V5 墙角后退）
  const vertexRings = buildVertexQuadRings(grid);
  const { walls, records: wallRecords, recordByKey: wallRecordByKey } = evaluateWalls(
    grid,
    voxels,
    masses,
    cellMassMap,
    vertexRings,
  );

  // 4. R9 + R10 + R11（含 R15 亭 / R16 阁顶层攒尖、J1 P1–P8/T1–T8 分类与雨链/檐角挂点）
  const { roofs, roofFeatures, roofAnchors, terraceDoorWallKeys } = evaluateRoofs(
    grid,
    voxels,
    masses,
    wallRecordByKey,
    nextFeatureId,
  );

  // 5. R6 + R7 + R8（含 J1 T8 露台高墙开门）：外墙开洞
  const { balconyFeatures } = evaluateOpenings(
    voxels,
    wallRecords,
    cellMassMap,
    seed,
    nextFeatureId,
    terraceDoorWallKeys,
  );

  // 6. R12 + R13 + R14：挑楼斜撑、廊桥/过街楼、吊脚柱
  const supports = evaluateSupports(grid, voxels, masses, cellMassMap);

  // 7. R16 + R17 + R18：阁、封闭水池、天井院（含天井种树点）
  const {
    features: spatialFeatures,
    anchors: spatialAnchors,
    pondQuadIds,
    courtyardYardQuadIds,
  } = evaluateSpatialFeatures(grid, voxels, masses, nextFeatureId);

  // 8. R19 + 环境挂点：烟囱、临水空台基种树点、临水空水面泊船点
  const extraAnchors = evaluateAnchors(
    grid,
    voxels,
    masses,
    plinths,
    roofs,
    openWater,
    pondQuadIds,
    courtyardYardQuadIds,
    seed,
  );

  // 9. J4 层间楼梯：L2规则，露台与相邻台基/露台间的外挂楼梯
  const { stairFeatures } = evaluateStairs(
    grid,
    voxels,
    masses,
    roofs,
    wallRecordByKey,
    nextFeatureId,
  );

  const features: Feature[] = [
    ...dockFeatures,
    ...roofFeatures,
    ...balconyFeatures,
    ...spatialFeatures,
    ...stairFeatures,
  ];
  const anchors: Anchor[] = [...dockAnchors, ...roofAnchors, ...spatialAnchors, ...extraAnchors];
  // 10. J3 V1–V8 竖向转角分类
  const corners = evaluateCorners(grid, voxels, cellMassMap, vertexRings);

  return {
    revision,
    seed,
    masses,
    plinths,
    walls,
    roofs,
    supports,
    features,
    anchors,
    openWater,
    corners,
  };
}
