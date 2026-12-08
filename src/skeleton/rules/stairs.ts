import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import type { IrregularQuadGrid } from '../../game/types';
import { hashFloat } from '../hash';
import { PLINTH_HEIGHT, levelTopY } from '../constants';
import type { Feature, RoofPatch, Vec3 } from '../types';
import { wallEdgeKey, type WallRecord } from './walls';

export interface StairEvaluationResult {
  stairFeatures: Feature[];
}

interface StairCandidate {
  feature: Omit<Feature, 'id'>;
  hash: number;
}

function findTerraceAtQuad(roofs: RoofPatch[], quadId: number): RoofPatch | undefined {
  return roofs.find((roof) => roof.pClass === 'P4' && roof.cellIds.includes(quadId));
}

/**
 * L2: connect a P4 terrace to an adjacent lower plinth or P4 terrace with a one-storey drop.
 * Candidates require a real exterior wall segment at least 0.9 units long.
 */
export function evaluateStairs(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  roofs: RoofPatch[],
  wallRecordByKey: Map<string, WallRecord>,
  nextFeatureId: () => number,
  seed: number,
): StairEvaluationResult {
  const candidatesByMass = new Map<number, StairCandidate[]>();
  const terraces = roofs.filter((roof) => roof.pClass === 'P4').sort((a, b) => a.id - b.id);
  const buildingQuadIds = new Set<number>();
  for (const voxel of voxels.values()) {
    if (voxel.y > 0) buildingQuadIds.add(voxel.quadId);
  }

  for (const terrace of terraces) {
    if (terrace.massId === null) continue;
    const terraceCandidates: StairCandidate[] = [];

    for (const quadId of [...terrace.cellIds].sort((a, b) => a - b)) {
      const quad = grid.quads[quadId];
      if (!quad) continue;

      for (let edgeIdx = 0; edgeIdx < quad.edges.length; edgeIdx++) {
        const edge = quad.edges[edgeIdx];
        const neighborId = edge.neighborId;
        if (neighborId === null) continue;

        let targetLevel: number | undefined;
        let lowerY: number | undefined;
        if (voxels.has(coordKey(neighborId, 0)) && !buildingQuadIds.has(neighborId)) {
          targetLevel = 0;
          lowerY = PLINTH_HEIGHT;
        } else {
          const neighborTerrace = findTerraceAtQuad(roofs, neighborId);
          if (!neighborTerrace || neighborTerrace.id === terrace.id) continue;
          targetLevel = neighborTerrace.level;
          lowerY = (neighborTerrace.baseY ?? levelTopY(neighborTerrace.level)) + 0.012;
        }

        if (Math.abs(terrace.level - targetLevel) !== 1 || lowerY === undefined) continue;

        const wall = wallRecordByKey.get(wallEdgeKey(quadId, terrace.level, edgeIdx));
        if (!wall || wall.segment.kind !== 'exterior') continue;

        const wallDx = wall.segment.b.x - wall.segment.a.x;
        const wallDz = wall.segment.b.z - wall.segment.a.z;
        const wallLength = Math.hypot(wallDx, wallDz);
        if (wallLength < 0.9) continue;

        const upperY = (terrace.baseY ?? levelTopY(terrace.level)) + 0.012;
        if (upperY <= lowerY) continue;

        const outward = wall.segment.outward;
        const centerX = (wall.segment.a.x + wall.segment.b.x) * 0.5;
        const centerZ = (wall.segment.a.z + wall.segment.b.z) * 0.5;
        const run = Math.min(0.82, wallLength * 0.78);
        const upper: Vec3 = {
          x: centerX - outward.x * 0.025,
          y: upperY,
          z: centerZ - outward.z * 0.025,
        };
        const lower: Vec3 = {
          x: centerX + outward.x * run,
          y: lowerY,
          z: centerZ + outward.z * run,
        };
        const rise = upperY - lowerY;
        const feature: Omit<Feature, 'id'> = {
          kind: 'staircase',
          quadId,
          massId: terrace.massId,
          pos: {
            x: (upper.x + lower.x) * 0.5,
            y: (upper.y + lower.y) * 0.5,
            z: (upper.z + lower.z) * 0.5,
          },
          dir: outward,
          staircase: {
            lower,
            upper,
            width: Math.min(0.58, wallLength * 0.62),
            stepCount: Math.max(5, Math.min(8, Math.ceil(rise / 0.16))),
          },
        };

        terraceCandidates.push({
          feature,
          hash: hashFloat(quadId, terrace.level, seed, 700 + edgeIdx),
        });
      }
    }

    if (terraceCandidates.length === 0) continue;
    terraceCandidates.sort(
      (a, b) =>
        a.hash - b.hash ||
        a.feature.quadId - b.feature.quadId ||
        a.feature.dir.x - b.feature.dir.x ||
        a.feature.dir.z - b.feature.dir.z,
    );
    const list = candidatesByMass.get(terrace.massId);
    if (list) list.push(terraceCandidates[0]);
    else candidatesByMass.set(terrace.massId, [terraceCandidates[0]]);
  }

  const stairFeatures: Feature[] = [];
  for (const candidates of candidatesByMass.values()) {
    candidates.sort(
      (a, b) =>
        a.hash - b.hash ||
        a.feature.quadId - b.feature.quadId ||
        a.feature.dir.x - b.feature.dir.x ||
        a.feature.dir.z - b.feature.dir.z,
    );
    for (let index = 0; index < candidates.length && index < 2; index++) {
      if (index === 1 && candidates[index].hash >= 0.5) continue;
      stairFeatures.push({
        ...candidates[index].feature,
        id: nextFeatureId(),
      });
    }
  }

  return { stairFeatures };
}
