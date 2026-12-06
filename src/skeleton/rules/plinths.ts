import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import { quadEdgeOutwardNormal } from '../../game/quadGrid';
import type { IrregularQuadGrid } from '../../game/types';
import { PLINTH_HEIGHT } from '../constants';
import { hashU32 } from '../hash';
import type { Anchor, Feature, Plinth, Vec3 } from '../types';

export interface PlinthRuleResult {
  plinths: Plinth[];
  openWater: number[];
  dockFeatures: Feature[];
  dockAnchors: Anchor[];
}

/**
 * 规则 R1 与 R2：
 * - R1：第 0 层体素生成石台基，临水边生成驳岸与水线湿痕信息；无第 0 层体素的格子记入 openWater。
 * - R2：台基临水边按确定性哈希约每 5 段选 1 段生成河埠头（hasDock = true），并产出 Feature 与 Anchor。
 */
export function evaluatePlinths(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  seed: number,
  nextFeatureId: () => number,
): PlinthRuleResult {
  const plinths: Plinth[] = [];
  const openWater: number[] = [];
  const dockFeatures: Feature[] = [];
  const dockAnchors: Anchor[] = [];

  for (let quadId = 0; quadId < grid.quads.length; quadId++) {
    const quad = grid.quads[quadId];
    const hasPlinth = voxels.has(coordKey(quadId, 0));

    if (!hasPlinth) {
      openWater.push(quadId);
      continue;
    }

    const corners: Vec3[] = quad.verts.map((v) => ({
      x: v.x,
      y: PLINTH_HEIGHT,
      z: v.z,
    }));

    const waterEdges: Plinth['waterEdges'] = [];

    for (let edgeIdx = 0; edgeIdx < 4; edgeIdx++) {
      const edge = quad.edges[edgeIdx];
      const neighborHasPlinth =
        edge.neighborId !== null && voxels.has(coordKey(edge.neighborId, 0));

      if (neighborHasPlinth) continue;

      const vA = quad.verts[edgeIdx];
      const vB = quad.verts[(edgeIdx + 1) % 4];
      const n = quadEdgeOutwardNormal(quad, edgeIdx);

      const a: Vec3 = { x: vA.x, y: PLINTH_HEIGHT, z: vA.z };
      const b: Vec3 = { x: vB.x, y: PLINTH_HEIGHT, z: vB.z };
      const outward: Vec3 = { x: n.x, y: 0, z: n.z };

      // R2：临水边按确定性哈希约 1/5 概率出河埠头
      const hasDock = hashU32(quadId, 0, seed, 100 + edgeIdx) % 5 === 0;

      waterEdges.push({
        edgeIdx,
        a,
        b,
        outward,
        hasDock,
      });

      if (hasDock) {
        const midPos: Vec3 = {
          x: (vA.x + vB.x) * 0.5,
          y: PLINTH_HEIGHT * 0.5,
          z: (vA.z + vB.z) * 0.5,
        };
        dockFeatures.push({
          id: nextFeatureId(),
          kind: 'dock',
          quadId,
          massId: null,
          pos: midPos,
          dir: outward,
        });
        dockAnchors.push({
          kind: 'dock',
          pos: midPos,
          dir: outward,
          massId: null,
        });
      }
    }

    plinths.push({
      quadId,
      corners,
      height: PLINTH_HEIGHT,
      waterEdges,
    });
  }

  return {
    plinths,
    openWater,
    dockFeatures,
    dockAnchors,
  };
}
