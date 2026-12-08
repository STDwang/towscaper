import { coordKey, setVoxel, type VoxelGrid } from './gridLogic';
import { createInfiniteQuadGrid } from './quadGrid';
import type { IrregularQuadGrid, PaletteId } from './types';

export const V2_GRID_RINGS = 48;
export const V2_LEGACY_GRID_RINGS = 6;
export const V2_DEFAULT_SEED = 202605;

const PALETTES: readonly PaletteId[] = ['ink', 'wood', 'slate'];

/** 确定性 mulberry32 PRNG（严禁使用 Math.random） */
function createDeterministicRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 生成可按需扩展的不规则四边形搭建画布。
 */
export function createV2Grid(seed = V2_DEFAULT_SEED, chunks?: readonly string[]): IrregularQuadGrid {
  return createInfiniteQuadGrid(seed, chunks);
}

/**
 * 从 startQuad 出发沿 edgeIdx 方向尽量直行（走对边），返回连续不重复的格子路径。
 */
function walkStraightChain(
  grid: IrregularQuadGrid,
  startQuadId: number,
  startEdgeIdx: number,
  maxLen: number,
  forbidden: Set<number>,
): number[] {
  const path: number[] = [];
  const seen = new Set<number>(forbidden);

  let curId = startQuadId;
  let exitEdge = startEdgeIdx;

  while (path.length < maxLen) {
    if (seen.has(curId)) break;
    seen.add(curId);
    path.push(curId);

    const q = grid.quads[curId];
    const edge = q.edges[exitEdge];
    if (edge.neighborId === null) break;
    curId = edge.neighborId;
    exitEdge = (edge.neighborEdgeIdx + 2) % 4;
  }

  return path;
}

/**
 * 检查某格是否与 occupiedHouseQuads 中任意格子共边或重合。
 */
function touchesHouseSet(
  grid: IrregularQuadGrid,
  quadId: number,
  occupiedHouseQuads: Set<number>,
): boolean {
  if (occupiedHouseQuads.has(quadId)) return true;
  const q = grid.quads[quadId];
  for (let ei = 0; ei < 4; ei++) {
    const nid = q.edges[ei].neighborId;
    if (nid !== null && occupiedHouseQuads.has(nid)) return true;
  }
  return false;
}

/**
 * 在不规则网格上寻找满足「6 格沿河 2 层街屋 + 前排临水空台基 + 外侧开阔水面」的河岸带（C14 + C04）。
 */
function findRiversideStreetStrip(
  grid: IrregularQuadGrid,
  length = 6,
): { houseChain: number[]; streetQuads: number[]; waterQuads: number[] } | null {
  // 优先从靠近中心的内环格子开始搜索，保证整座水乡居中美观
  const candidates = [...grid.quads]
    .filter((q) => q.distFromOrigin < grid.radius * 0.45)
    .sort((a, b) => a.distFromOrigin - b.distFromOrigin);

  for (const start of candidates) {
    for (let dirEdge = 0; dirEdge < 4; dirEdge++) {
      const chain = walkStraightChain(grid, start.id, dirEdge, length, new Set());
      if (chain.length < length) continue;

      const chainSet = new Set<number>(chain);

      // 尝试在路径左侧或右侧找到一条不重合的 1 格宽沿河空台基带，且台基外侧还有空水面
      for (const sideOffset of [1, 3]) {
        const streetQuads: number[] = [];
        const streetSet = new Set<number>();
        const waterQuads: number[] = [];
        let valid = true;

        let curEdgeDir = dirEdge;
        for (let i = 0; i < chain.length; i++) {
          const q = grid.quads[chain[i]];
          if (i > 0) {
            // 更新当前格沿前进方向的出边索引
            const prevId = chain[i - 1];
            const backEdge = q.edges.findIndex((e) => e.neighborId === prevId);
            if (backEdge < 0) {
              valid = false;
              break;
            }
            curEdgeDir = (backEdge + 2) % 4;
          }

          const sideEdge = (curEdgeDir + sideOffset) % 4;
          const streetId = q.edges[sideEdge].neighborId;
          if (streetId === null || chainSet.has(streetId) || streetSet.has(streetId)) {
            valid = false;
            break;
          }
          streetSet.add(streetId);
          streetQuads.push(streetId);

          // 确认台基外侧紧贴空水面格
          const sq = grid.quads[streetId];
          const outerEdge = (q.edges[sideEdge].neighborEdgeIdx + 2) % 4;
          const waterId = sq.edges[outerEdge].neighborId;
          if (waterId !== null && !chainSet.has(waterId) && !streetSet.has(waterId)) {
            waterQuads.push(waterId);
          }
        }

        if (valid && streetQuads.length === length && waterQuads.length >= 4) {
          return { houseChain: chain, streetQuads, waterQuads };
        }
      }
    }
  }

  return null;
}

/**
 * 新版 v2 江南水乡演示岛生成器（基于第 0 层台基 + y>=1 房屋的新规则）：
 * 同时包含：
 * - C04 / C14：沿河 2 层 6 格连续长屋街区 + 2 格宽临水台基（出 R6/R7/R8/R19 烟囱与沿河空地）；
 * - C05：异色联排分户马头墙（`horseHeadTop = true`）；
 * - C10：跨水石拱廊桥（`Support(kind: 'arch_bridge')`）；
 * - C12：独立单格 4 层高阁（`Feature(kind: 'tower')` + 攒尖顶）；
 * - 充足的临水空台基（`tree_spot`、`dock`）与开阔河道水面（`boat_spot`）。
 */
export function createV2DemoIsland(grid: IrregularQuadGrid): VoxelGrid {
  const voxels: VoxelGrid = new Map();
  const houseQuads = new Set<number>();
  const reservedWater = new Set<number>();

  // 1. 核心沿河街屋（C14 + C04）：6 格粉墙黛瓦（fen）2 层长屋 + 前排 6 格临水空台基
  const strip = findRiversideStreetStrip(grid, 6);
  if (strip) {
    for (const qid of strip.houseChain) {
      setVoxel(grid, voxels, qid, 0, 'fen', 1);
      setVoxel(grid, voxels, qid, 1, 'fen', 2);
      setVoxel(grid, voxels, qid, 2, 'fen', 3);
      houseQuads.add(qid);
    }
    for (const qid of strip.streetQuads) {
      setVoxel(grid, voxels, qid, 0, 'fen', 1);
    }
    for (const qid of strip.waterQuads) {
      reservedWater.add(qid);
    }
  }

  // 2. 异色分户马头墙联排（C05）：两两异色（缃壁 xiang + 木楼 mu）同高 1 层
  const c05Candidates = [...grid.quads]
    .filter(
      (q) =>
        q.distFromOrigin < grid.radius * 0.65 &&
        !reservedWater.has(q.id) &&
        !touchesHouseSet(grid, q.id, houseQuads),
    )
    .sort((a, b) => a.distFromOrigin - b.distFromOrigin);

  let c05Placed = false;
  for (const start of c05Candidates) {
    for (let ei = 0; ei < 4; ei++) {
      const chain = walkStraightChain(grid, start.id, ei, 4, new Set([...houseQuads, ...reservedWater]));
      if (
        chain.length === 4 &&
        chain.every((id) => !touchesHouseSet(grid, id, houseQuads) && !reservedWater.has(id))
      ) {
        chain.forEach((qid, idx) => {
          const pal: PaletteId = idx < 2 ? 'xiang' : 'mu';
          setVoxel(grid, voxels, qid, 0, pal, 10 + idx);
          setVoxel(grid, voxels, qid, 1, pal, 20 + idx);
          houseQuads.add(qid);
        });
        c05Placed = true;
        break;
      }
    }
    if (c05Placed) break;
  }

  // 3. 石拱廊桥（C10）：绿瓦朱楹（lv）亭榭廊桥，两岸落地建 2 层，中间仅在 y=2 跨水
  let bridgePlaced = false;
  const bridgeCandidates = [...grid.quads]
    .filter(
      (q) =>
        q.distFromOrigin < grid.radius * 0.72 &&
        !voxels.has(coordKey(q.id, 0)) &&
        !houseQuads.has(q.id),
    )
    .sort((a, b) => a.distFromOrigin - b.distFromOrigin);

  for (const cand of bridgeCandidates) {
    for (const [eA, eB] of [
      [0, 2],
      [1, 3],
    ] as const) {
      const nA = cand.edges[eA].neighborId;
      const nB = cand.edges[eB].neighborId;
      if (nA === null || nB === null) continue;
      if (reservedWater.has(nA) || reservedWater.has(nB)) continue;
      // 优先让桥至少一端或两端避开已有高阁，确保两岸完整落地
      const aFree = !voxels.has(coordKey(nA, 0)) && !touchesHouseSet(grid, nA, houseQuads);
      const bFree = !voxels.has(coordKey(nB, 0)) && !touchesHouseSet(grid, nB, houseQuads);
      if (aFree && bFree) {
        for (const bankId of [nA, nB]) {
          setVoxel(grid, voxels, bankId, 0, 'lv', 30);
          setVoxel(grid, voxels, bankId, 1, 'lv', 31);
          setVoxel(grid, voxels, bankId, 2, 'lv', 32);
          houseQuads.add(bankId);
        }
        // 中间仅放 y=2 廊桥屋，下方保持纯水面
        setVoxel(grid, voxels, cand.id, 2, 'lv', 33);
        houseQuads.add(cand.id);
        reservedWater.add(cand.id);
        bridgePlaced = true;
        break;
      }
    }
    if (bridgePlaced) break;
  }

  // 4. 4 层高阁（C12）：青瓦朱楹（qing）楼阁，单格 4 层触发 R16 tower + 泥金宝顶
  const towerCandidates = [...grid.quads]
    .filter(
      (q) =>
        q.distFromOrigin < grid.radius * 0.75 &&
        !reservedWater.has(q.id) &&
        !voxels.has(coordKey(q.id, 0)) &&
        !touchesHouseSet(grid, q.id, houseQuads),
    )
    .sort((a, b) => a.distFromOrigin - b.distFromOrigin);

  if (towerCandidates.length > 0) {
    const tower = towerCandidates[0];
    setVoxel(grid, voxels, tower.id, 0, 'qing', 40);
    setVoxel(grid, voxels, tower.id, 1, 'qing', 41);
    setVoxel(grid, voxels, tower.id, 2, 'qing', 42);
    setVoxel(grid, voxels, tower.id, 3, 'qing', 43);
    setVoxel(grid, voxels, tower.id, 4, 'qing', 44);
    houseQuads.add(tower.id);

    // 在高阁旁补 1 格临水空台基广场供赏景与种梅树
    for (let ei = 0; ei < 4; ei++) {
      const nid = tower.edges[ei].neighborId;
      if (nid !== null && !voxels.has(coordKey(nid, 0)) && !reservedWater.has(nid)) {
        setVoxel(grid, voxels, nid, 0, 'qing', 45);
        break;
      }
    }
  }

  // 5. 增补一栋粉墙朱栏（zhu）临水酒楼小筑（确保演示岛至少涵盖 5 套色：fen / xiang / mu / lv / qing / zhu）
  const tavernCandidates = [...grid.quads]
    .filter(
      (q) =>
        q.distFromOrigin < grid.radius * 0.72 &&
        !reservedWater.has(q.id) &&
        !voxels.has(coordKey(q.id, 0)) &&
        !touchesHouseSet(grid, q.id, houseQuads),
    )
    .sort((a, b) => a.distFromOrigin - b.distFromOrigin);
  if (tavernCandidates.length > 0) {
    const t = tavernCandidates[0];
    setVoxel(grid, voxels, t.id, 0, 'zhu', 50);
    setVoxel(grid, voxels, t.id, 1, 'zhu', 51);
    houseQuads.add(t.id);
  }

  return voxels;
}

/**
 * 新版 v2 确定性随机江南水乡生成器（基于第 0 层台基规则，严禁 Math.random）。
 */
export function createV2RandomIsland(
  grid: IrregularQuadGrid,
  seed = V2_DEFAULT_SEED,
): VoxelGrid {
  const rand = createDeterministicRng(seed);
  const voxels: VoxelGrid = new Map();
  const houseQuads = new Set<number>();

  const innerQuads = grid.quads.filter(
    (q) => q.distFromOrigin < grid.radius * 0.62 && q.edges.every((e) => e.neighborId !== null),
  );
  if (innerQuads.length === 0) return voxels;

  // 1. 生成 2~3 条有机连片街区台基（留出中间河道与空台基广场）
  const plinthQuads = new Set<number>();
  const clusterCount = 2 + Math.floor(rand() * 2);

  for (let c = 0; c < clusterCount; c++) {
    const start = innerQuads[Math.floor(rand() * innerQuads.length)];
    const frontier = [start.id];
    const targetSize = 10 + Math.floor(rand() * 8);
    let added = 0;

    while (frontier.length > 0 && added < targetSize) {
      const idx = Math.floor(rand() * frontier.length);
      const curId = frontier[idx];
      if (!plinthQuads.has(curId)) {
        plinthQuads.add(curId);
        setVoxel(grid, voxels, curId, 0, 'ink', added);
        added++;
      }

      const q = grid.quads[curId];
      const nbrs = q.edges
        .map((e) => e.neighborId)
        .filter(
          (nid): nid is number =>
            nid !== null &&
            !plinthQuads.has(nid) &&
            grid.quads[nid].distFromOrigin < grid.radius * 0.78,
        );
      if (nbrs.length === 0) {
        frontier.splice(idx, 1);
      } else {
        frontier.push(nbrs[Math.floor(rand() * nbrs.length)]);
      }
    }
  }

  // 2. 在约 65% 的台基上分色建 1~3 层连片房屋，其余约 35% 保留为临水街面与空场
  const plinthList = Array.from(plinthQuads).sort((a, b) => a - b);
  for (const qid of plinthList) {
    const roll = rand();
    if (roll < 0.35) continue;

    // 尽量沿用已建邻格色板以形成连片长屋，偶尔换色形成马头墙分户
    let pal: PaletteId = PALETTES[Math.floor(rand() * PALETTES.length)];
    const q = grid.quads[qid];
    if (rand() < 0.68) {
      for (let ei = 0; ei < 4; ei++) {
        const nid = q.edges[ei].neighborId;
        if (nid === null) continue;
        const nv = voxels.get(coordKey(nid, 1));
        if (nv) {
          pal = nv.palette;
          break;
        }
      }
    }

    const floors = roll > 0.88 ? 3 : roll > 0.58 ? 2 : 1;
    for (let y = 1; y <= floors; y++) {
      setVoxel(grid, voxels, qid, y, pal, qid * 10 + y);
    }
    houseQuads.add(qid);
  }

  // 3. 尝试架设 1 座跨水石拱廊桥（R13）
  const waterCandidates = grid.quads.filter(
    (q) => !plinthQuads.has(q.id) && q.distFromOrigin < grid.radius * 0.72,
  );
  for (let attempt = 0; attempt < waterCandidates.length; attempt++) {
    const cand = waterCandidates[(attempt * 7 + (seed >>> 0)) % waterCandidates.length];
    let built = false;
    for (const [eA, eB] of [
      [0, 2],
      [1, 3],
    ] as const) {
      const nA = cand.edges[eA].neighborId;
      const nB = cand.edges[eB].neighborId;
      if (nA === null || nB === null) continue;
      if (houseQuads.has(nA) && houseQuads.has(nB)) {
        const pal = voxels.get(coordKey(nA, 1))?.palette ?? 'slate';
        setVoxel(grid, voxels, nA, 2, pal, 500);
        setVoxel(grid, voxels, nB, 2, pal, 501);
        setVoxel(grid, voxels, cand.id, 2, pal, 502);
        houseQuads.add(cand.id);
        built = true;
        break;
      }
    }
    if (built) break;
  }

  // 4. 在外围找一处独立位置点缀 1 座 4 层高阁（R16）或临水单层亭（R15）
  const isolated = grid.quads.filter(
    (q) =>
      q.distFromOrigin < grid.radius * 0.75 &&
      !plinthQuads.has(q.id) &&
      !touchesHouseSet(grid, q.id, houseQuads),
  );
  if (isolated.length > 0) {
    const pick = isolated[Math.floor(rand() * isolated.length)];
    const pal = PALETTES[Math.floor(rand() * PALETTES.length)];
    const isTower = rand() > 0.35;
    setVoxel(grid, voxels, pick.id, 0, pal, 600);
    const height = isTower ? 4 : 1;
    for (let y = 1; y <= height; y++) {
      setVoxel(grid, voxels, pick.id, y, pal, 600 + y);
    }
  }

  return voxels;
}
