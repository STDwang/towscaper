import { coordKey, type VoxelGrid } from '../../game/gridLogic';
import type { IrregularQuadGrid } from '../../game/types';
import { LAYER_HEIGHT, PLINTH_HEIGHT, levelBottomY, levelTopY } from '../constants';
import type { Mass, Support, Vec3 } from '../types';

function normalize2D(x: number, z: number): { x: number; z: number } {
  const len = Math.hypot(x, z);
  if (len < 1e-8) return { x: 1, z: 0 };
  return { x: x / len, z: z / len };
}

/**
 * 判断某格在 level 层是否已落地（下方 level - 1 存在实体，且连续落到第 0 层台基或有实体支撑）。
 */
function isGroundedColumn(voxels: VoxelGrid, quadId: number, level: number): boolean {
  if (!voxels.has(coordKey(quadId, level))) return false;
  for (let y = level - 1; y >= 0; y--) {
    if (!voxels.has(coordKey(quadId, y))) return false;
  }
  return true;
}

/**
 * 规则 R12、R13、R14（悬空房屋体素的结构支撑）：
 * 仅作用于 y >= 1 且正下方 (quadId, y - 1) 为空的房屋体素，按优先级判定：
 * - R13（廊桥/过街楼）：对边两侧均存在已落地的房屋体素 → 下方为水生成 arch_bridge，下方为台基生成 street_arch；
 * - R12（挑楼）：同层存在相邻的同体块体素 → 生成 corbel 斜撑；
 * - R14（吊脚）：其余悬空体素 → 生成 stilt 吊脚柱，垂直落到下方屋面、台基或水面。
 */
export function evaluateSupports(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  masses: Mass[],
  cellMassMap: Map<string, number>,
): Support[] {
  const supports: Support[] = [];
  let nextSupportId = 1;
  /** 按 (cornerVertexId, level) 去重：同一角点、同一层范围内最多一根吊脚柱（docs/05 4.4） */
  const seenStiltCorner = new Set<string>();

  for (const mass of masses) {
    for (const cell of mass.cells) {
      const { quadId, y: level } = cell;
      // 下方已有体素（台基或低层房屋）时无需额外支撑
      if (voxels.has(coordKey(quadId, level - 1))) {
        continue;
      }

      const quad = grid.quads[quadId];
      const topY = levelBottomY(level);
      const topPos: Vec3 = { x: quad.center.x, y: topY, z: quad.center.z };

      // 向下扫描寻找最近的落脚平面（低层屋顶 / 台基 / 水面）
      let highestBelowBuildingY = -1;
      for (let scanY = level - 1; scanY >= 1; scanY--) {
        if (voxels.has(coordKey(quadId, scanY))) {
          highestBelowBuildingY = scanY;
          break;
        }
      }
      const hasPlinthBelow = voxels.has(coordKey(quadId, 0));

      // R13：检查两组对边 (0, 2) 与 (1, 3)，是否恰好连接两侧各自落地的体块
      let bridgePair: [number, number] | null = null;
      if (highestBelowBuildingY < 0) {
        for (const [eA, eB] of [
          [0, 2],
          [1, 3],
        ] as const) {
          const nA = quad.edges[eA].neighborId;
          const nB = quad.edges[eB].neighborId;
          if (nA === null || nB === null) continue;
          if (isGroundedColumn(voxels, nA, level) && isGroundedColumn(voxels, nB, level)) {
            bridgePair = [nA, nB];
            break;
          }
        }
      }

      if (bridgePair !== null) {
        const qA = grid.quads[bridgePair[0]];
        const qB = grid.quads[bridgePair[1]];
        const span = normalize2D(qB.center.x - qA.center.x, qB.center.z - qA.center.z);
        const kind: Support['kind'] = hasPlinthBelow ? 'street_arch' : 'arch_bridge';
        const bottomY = hasPlinthBelow ? PLINTH_HEIGHT : 0;

        supports.push({
          id: nextSupportId++,
          massId: mass.id,
          quadId,
          level,
          kind,
          topPos,
          bottomPos: { x: quad.center.x, y: bottomY, z: quad.center.z },
          dir: { x: span.x, y: 0, z: span.z },
        });
        continue;
      }

      // R12：同层存在相邻同体块体素 → 挑楼斜撑 corbel
      let corbelNeighborId: number | null = null;
      for (let ei = 0; ei < 4; ei++) {
        const nid = quad.edges[ei].neighborId;
        if (nid === null) continue;
        if (cellMassMap.get(coordKey(nid, level)) !== mass.id) continue;
        // 优先选择下方也有承重墙的同体块邻格
        if (voxels.has(coordKey(nid, level - 1))) {
          corbelNeighborId = nid;
          break;
        }
        if (corbelNeighborId === null) {
          corbelNeighborId = nid;
        }
      }

      if (corbelNeighborId !== null) {
        const nbr = grid.quads[corbelNeighborId];
        const toward = normalize2D(nbr.center.x - quad.center.x, nbr.center.z - quad.center.z);
        const bottomY = Math.max(0, topY - LAYER_HEIGHT);

        supports.push({
          id: nextSupportId++,
          massId: mass.id,
          quadId,
          level,
          kind: 'corbel',
          topPos,
          bottomPos: {
            x: (quad.center.x + nbr.center.x) * 0.5,
            y: bottomY,
            z: (quad.center.z + nbr.center.z) * 0.5,
          },
          dir: { x: toward.x, y: 0, z: toward.z },
        });
        continue;
      }

      // R14：吊脚柱按格子角点建模（相邻悬空格共用角点柱，同一角点同层只生成一根）
      // 柱脚落到下方屋面、台基顶面，或落水延伸至水面以下 -0.30（docs/05 4.4）
      let stiltBottomY = -0.3;
      let touchesWater = true;
      if (highestBelowBuildingY >= 1) {
        stiltBottomY = levelTopY(highestBelowBuildingY);
        touchesWater = false;
      } else if (hasPlinthBelow) {
        stiltBottomY = PLINTH_HEIGHT;
        touchesWater = false;
      }

      for (let k = 0; k < 4; k++) {
        const vid = quad.vertIndices[k];
        const cornerKey = `${vid}_${level}`;
        if (seenStiltCorner.has(cornerKey)) continue;
        seenStiltCorner.add(cornerKey);

        const v = quad.verts[k];
        supports.push({
          id: nextSupportId++,
          massId: mass.id,
          quadId,
          level,
          kind: 'stilt',
          topPos: { x: v.x, y: topY, z: v.z },
          bottomPos: { x: v.x, y: stiltBottomY, z: v.z },
          dir: { x: 0, y: -1, z: 0 },
          cornerVertexId: vid,
          touchesWater,
        });
      }
    }
  }

  return supports;
}
