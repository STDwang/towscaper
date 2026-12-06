import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import type { IrregularQuadGrid } from '../../game/types';
import { PLINTH_HEIGHT, RIDGE_HEIGHT, levelTopY } from '../constants';
import { hashU32 } from '../hash';
import type { Anchor, Mass, Plinth, RoofPatch } from '../types';

/**
 * 规则 R19（烟囱）与环境挂点（tree_spot、boat_spot）：
 * - R19：每个体块按屋面格数每 6 格 1 个烟囱，位置由确定性哈希决定 → Anchor(kind: 'chimney')；
 * - tree_spot：临水空台基（无房屋且非 R18 重复点）→ Anchor(kind: 'tree_spot')；
 * - boat_spot：紧贴台基或房屋的临水空水面（排除 R17 封闭小池）→ Anchor(kind: 'boat_spot')。
 * （注：dock 由 R2 生成，eave_corner 与 rain_chain 由 R9 屋面规则生成，R18 天井院 tree_spot 由 features.ts 生成。）
 */
export function evaluateAnchors(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  masses: Mass[],
  plinths: Plinth[],
  roofs: RoofPatch[],
  openWater: number[],
  pondQuadIds: Set<number>,
  courtyardYardQuadIds: Set<number>,
  seed: number,
): Anchor[] {
  const anchors: Anchor[] = [];

  const hasBuilding = new Set<number>();
  for (const voxel of voxels.values()) {
    if (voxel.y >= 1) {
      hasBuilding.add(voxel.quadId);
    }
  }

  // 1. R19：按体块统计屋面格数，每 6 格产 1 个烟囱，位置由确定性哈希决定
  const roofCellsByMass = new Map<number, Array<{ quadId: number; level: number }>>();
  for (const roof of roofs) {
    if (roof.kind === 'spire') continue;
    let list = roofCellsByMass.get(roof.massId);
    if (!list) {
      list = [];
      roofCellsByMass.set(roof.massId, list);
    }
    for (const quadId of roof.cellIds) {
      list.push({ quadId, level: roof.level });
    }
  }

  for (const mass of masses) {
    const candidates = roofCellsByMass.get(mass.id);
    if (!candidates || candidates.length < 6) continue;

    const chimneyCount = Math.floor(candidates.length / 6);
    const ranked = [...candidates].sort((a, b) => {
      const ha = hashU32(a.quadId, a.level, seed, 500 + mass.id);
      const hb = hashU32(b.quadId, b.level, seed, 500 + mass.id);
      if (ha !== hb) return ha - hb;
      return a.quadId !== b.quadId ? a.quadId - b.quadId : a.level - b.level;
    });

    for (let i = 0; i < chimneyCount; i++) {
      const pick = ranked[i];
      const quad = grid.quads[pick.quadId];
      anchors.push({
        kind: 'chimney',
        pos: {
          x: quad.center.x,
          y: levelTopY(pick.level) + RIDGE_HEIGHT * 0.72,
          z: quad.center.z,
        },
        dir: { x: 0, y: 1, z: 0 },
        massId: mass.id,
      });
    }
  }

  // 2. tree_spot：临水空台基（上方无房屋、有临水边、且未已被 R18 标记）
  for (const plinth of plinths) {
    if (hasBuilding.has(plinth.quadId)) continue;
    if (courtyardYardQuadIds.has(plinth.quadId)) continue;
    if (plinth.waterEdges.length === 0) continue;

    const quad = grid.quads[plinth.quadId];
    const firstWater = plinth.waterEdges[0];
    anchors.push({
      kind: 'tree_spot',
      pos: { x: quad.center.x, y: PLINTH_HEIGHT, z: quad.center.z },
      dir: { ...firstWater.outward },
      massId: null,
    });
  }

  // 3. boat_spot：紧贴台基或房屋的临水空水面（排除 R17 封闭小池与上方有建筑覆盖的格子）
  for (const quadId of openWater) {
    if (pondQuadIds.has(quadId)) continue;
    if (hasBuilding.has(quadId)) continue;

    const quad = grid.quads[quadId];
    let bankEdgeIdx = -1;
    for (let ei = 0; ei < 4; ei++) {
      const nid = quad.edges[ei].neighborId;
      if (nid !== null && (voxels.has(coordKey(nid, 0)) || hasBuilding.has(nid))) {
        bankEdgeIdx = ei;
        break;
      }
    }
    if (bankEdgeIdx < 0) continue;

    // 船头方向沿岸边切向
    const vA = quad.verts[bankEdgeIdx];
    const vB = quad.verts[(bankEdgeIdx + 1) % 4];
    const dx = vB.x - vA.x;
    const dz = vB.z - vA.z;
    const len = Math.hypot(dx, dz) || 1;

    anchors.push({
      kind: 'boat_spot',
      pos: { x: quad.center.x, y: 0, z: quad.center.z },
      dir: { x: dx / len, y: 0, z: dz / len },
      massId: null,
    });
  }

  return anchors;
}
