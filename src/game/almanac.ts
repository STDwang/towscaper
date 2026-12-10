import { coordKey, type VoxelGrid } from './gridLogic';
import type { StorageLike } from './persist';
import type { IrregularQuadGrid, PaletteId } from './types';
import type { Skeleton } from '../skeleton/types';

/**
 * 江南营造图鉴与发现解锁系统（移植自 littlecity.io guide/entries.ts + ui/unlock.ts 思路）：
 * - 收录 12 种《口袋江南》真实骨架规则（R1–R18）生成的江南建筑形制；
 * - 每条图鉴自带纯函数判定 `matches(skeleton)` 与最小可验证配方 `buildRecipe(grid)`，单测保证配方与规则永不漂移；
 * - `AlmanacCollector` 区分「玩家亲手搭出 (`inHand`)」与随机/读档，首次亲手拼出时弹出解锁提示并持久化。
 */

export const ALMANAC_STORAGE_KEY = 'pocket_jiangnan_almanac_v1';

export type AlmanacCategory = 'water' | 'house' | 'bridge' | 'landmark';

export interface AlmanacEntry {
  id: string;
  title: string;
  category: AlmanacCategory;
  categoryLabel: string;
  recipeHint: string;
  lore: string;
  matches(skeleton: Skeleton): boolean;
  buildRecipe(grid: IrregularQuadGrid): VoxelGrid;
}

function setCell(
  voxels: VoxelGrid,
  quadId: number,
  y: number,
  palette: PaletteId = 'fen',
): void {
  voxels.set(coordKey(quadId, y), { quadId, y, palette, placedAt: 0 });
}

function quadNeighbors(grid: IrregularQuadGrid, quadId: number): number[] {
  const q = grid.quads[quadId];
  if (!q) return [];
  const out: number[] = [];
  for (let i = 0; i < q.edges.length; i++) {
    const n = q.edges[i]!.neighborId;
    if (n !== null) out.push(n);
  }
  return out;
}

function isBorderQuad(grid: IrregularQuadGrid, quadId: number): boolean {
  const q = grid.quads[quadId];
  if (!q) return true;
  return q.edges.some((e) => e.neighborId === null);
}

function findCenterQuad(grid: IrregularQuadGrid): number {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < grid.quads.length; i++) {
    const q = grid.quads[i]!;
    if (isBorderQuad(grid, q.id)) continue;
    const d = q.center.x * q.center.x + q.center.z * q.center.z;
    if (d < bestDist) {
      bestDist = d;
      best = q.id;
    }
  }
  return best;
}

/** 沿邻接关系走出一串不重复的连续格子 */
function walkChain(grid: IrregularQuadGrid, startId: number, count: number): number[] {
  const result = [startId];
  const used = new Set<number>([startId]);
  let prevDirX = 1;
  let prevDirZ = 0;

  while (result.length < count) {
    const cur = grid.quads[result[result.length - 1]!]!;
    let bestId = -1;
    let bestDot = -Infinity;
    for (const nbrId of quadNeighbors(grid, cur.id)) {
      if (used.has(nbrId)) continue;
      const nq = grid.quads[nbrId];
      if (!nq || isBorderQuad(grid, nbrId)) continue;
      const dx = nq.center.x - cur.center.x;
      const dz = nq.center.z - cur.center.z;
      const len = Math.hypot(dx, dz) || 1;
      const dot = (dx / len) * prevDirX + (dz / len) * prevDirZ;
      if (dot > bestDot) {
        bestDot = dot;
        bestId = nbrId;
      }
    }
    if (bestId < 0) break;
    const chosen = grid.quads[bestId]!;
    const dx = chosen.center.x - cur.center.x;
    const dz = chosen.center.z - cur.center.z;
    const len = Math.hypot(dx, dz) || 1;
    prevDirX = dx / len;
    prevDirZ = dz / len;
    result.push(bestId);
    used.add(bestId);
  }
  return result;
}

/** 获取以中心格及其全部四邻（十字五格）组成的簇，用于天井院 / 围合池 */
function getCrossCluster(grid: IrregularQuadGrid, centerId: number): { center: number; ring: number[] } {
  const ring = quadNeighbors(grid, centerId).filter((id) => !isBorderQuad(grid, id));
  return { center: centerId, ring };
}

/** 获取 3x3 紧凑邻域（至少 9 格）用于触发合院屋面 */
function getCompactCluster(grid: IrregularQuadGrid, centerId: number, targetCount = 9): number[] {
  const visited = new Set<number>([centerId]);
  const queue = [centerId];
  const origin = grid.quads[centerId]!.center;
  while (queue.length > 0 && visited.size < targetCount) {
    const id = queue.shift()!;
    const nbrs = quadNeighbors(grid, id).sort((a, b) => {
      const qa = grid.quads[a]!.center;
      const qb = grid.quads[b]!.center;
      const da = Math.hypot(qa.x - origin.x, qa.z - origin.z);
      const db = Math.hypot(qb.x - origin.x, qb.z - origin.z);
      return da - db;
    });
    for (const n of nbrs) {
      if (visited.size >= targetCount) break;
      if (isBorderQuad(grid, n) || visited.has(n)) continue;
      visited.add(n);
      queue.push(n);
    }
  }
  return Array.from(visited);
}

export const ALMANAC_ENTRIES: readonly AlmanacEntry[] = [
  {
    id: 'plinth',
    title: '青石台基',
    category: 'water',
    categoryLabel: '临水',
    recipeHint: '在水面上轻点任意一格，即起青石驳岸台基。',
    lore: '江南枕河而居，先垒青石驳岸，再于其上起屋设街。',
    matches: (s) => s.plinths.length > 0,
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      setCell(v, findCenterQuad(grid), 0);
      return v;
    },
  },
  {
    id: 'dock',
    title: '河埠石阶',
    category: 'water',
    categoryLabel: '临水',
    recipeHint: '沿水面连续铺设 5 格以上石台基，岸边会自动生出下水埠头石阶。',
    lore: '河埠头是水乡门户，晨起浣衣淘米、暮晚停靠乌篷船。',
    matches: (s) => s.features.some((f) => f.kind === 'dock'),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      for (const id of walkChain(grid, findCenterQuad(grid), 6)) {
        setCell(v, id, 0);
      }
      return v;
    },
  },
  {
    id: 'pavilion',
    title: '攒尖凉亭',
    category: 'landmark',
    categoryLabel: '地标',
    recipeHint: '在单格石台基上单独叠 1 层房屋，自动起翘四角攒尖亭顶。',
    lore: '水心孤亭四面通透，常立于渡口或园池一隅供人歇脚听雨。',
    matches: (s) => s.features.some((f) => f.kind === 'pavilion'),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      const c = findCenterQuad(grid);
      setCell(v, c, 0, 'lv');
      setCell(v, c, 1, 'lv');
      return v;
    },
  },
  {
    id: 'gable_house',
    title: '联排长屋',
    category: 'house',
    categoryLabel: '民居',
    recipeHint: '用同一套色并排搭 3 格单层屋，屋面自动打通成连续双坡悬山。',
    lore: '同色相连则屋脊贯通，沿河形成粉墙黛瓦的江南民居长卷。',
    matches: (s) => s.roofs.some((r) => r.kind === 'gable' && r.cellIds.length >= 3),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      for (const id of walkChain(grid, findCenterQuad(grid), 3)) {
        setCell(v, id, 0, 'fen');
        setCell(v, id, 1, 'fen');
      }
      return v;
    },
  },
  {
    id: 'horse_head',
    title: '马头风火墙',
    category: 'house',
    categoryLabel: '民居',
    recipeHint: '将两种不同设色的同高房屋紧贴并排，交界处自动升起阶梯马头墙。',
    lore: '徽派与江南水乡常见的封火墙，高低错落以隔火护宅。',
    matches: (s) => s.walls.some((w) => w.kind === 'party' && Boolean(w.horseHeadTop)),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      const chain = walkChain(grid, findCenterQuad(grid), 2);
      setCell(v, chain[0]!, 0, 'fen');
      setCell(v, chain[0]!, 1, 'fen');
      if (chain[1] !== undefined) {
        setCell(v, chain[1], 0, 'zhu');
        setCell(v, chain[1], 1, 'zhu');
      }
      return v;
    },
  },
  {
    id: 'lean_to',
    title: '错层披檐',
    category: 'house',
    categoryLabel: '民居',
    recipeHint: '在两格联排屋的其中一格加盖二层，低处自然转为贴高墙的披檐。',
    lore: '前低后高、重檐叠错，最易营造水乡街巷的层次天际线。',
    matches: (s) => s.roofs.some((r) => r.kind === 'lean_to'),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      const chain = walkChain(grid, findCenterQuad(grid), 3);
      for (const id of chain) {
        setCell(v, id, 0, 'fen');
        setCell(v, id, 1, 'fen');
      }
      setCell(v, chain[0]!, 2, 'fen');
      return v;
    },
  },
  {
    id: 'corbel',
    title: '临水挑楼',
    category: 'water',
    categoryLabel: '临水',
    recipeHint: '在二层房屋旁紧贴水面多伸出一格悬空屋，下方自动生出木斜撑。',
    lore: '临河惜地，民居二楼常向河面挑出半间，以木撑承托如枕波而立。',
    matches: (s) => s.supports.some((sp) => sp.kind === 'corbel'),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      const chain = walkChain(grid, findCenterQuad(grid), 2);
      setCell(v, chain[0]!, 0, 'mu');
      setCell(v, chain[0]!, 1, 'mu');
      setCell(v, chain[0]!, 2, 'mu');
      if (chain[1] !== undefined) {
        setCell(v, chain[1], 2, 'mu');
      }
      return v;
    },
  },
  {
    id: 'arch_bridge',
    title: '石拱廊桥',
    category: 'bridge',
    categoryLabel: '桥廊',
    recipeHint: '两栋屋隔开一格水面，在二层把中间连起来，水面上自动架起石拱桥。',
    lore: '虹桥卧波、上覆瓦廊，既可通行避雨，又留出拱洞让乌篷船穿过。',
    matches: (s) => s.supports.some((sp) => sp.kind === 'arch_bridge'),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      const chain = walkChain(grid, findCenterQuad(grid), 3);
      if (chain.length >= 3) {
        setCell(v, chain[0]!, 0, 'zhu');
        setCell(v, chain[0]!, 1, 'zhu');
        setCell(v, chain[0]!, 2, 'zhu');
        setCell(v, chain[2]!, 0, 'zhu');
        setCell(v, chain[2]!, 1, 'zhu');
        setCell(v, chain[2]!, 2, 'zhu');
        setCell(v, chain[1]!, 2, 'zhu');
      }
      return v;
    },
  },
  {
    id: 'street_arch',
    title: '跨街过街楼',
    category: 'bridge',
    categoryLabel: '桥廊',
    recipeHint: '三格石台基两端起二层屋，中间留空街道、二层凌空连通即成过街楼。',
    lore: '楼下通街市、楼上连宅院，是江南古镇最富烟火气的跨巷形制。',
    matches: (s) => s.supports.some((sp) => sp.kind === 'street_arch'),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      const chain = walkChain(grid, findCenterQuad(grid), 3);
      if (chain.length >= 3) {
        setCell(v, chain[0]!, 0, 'zhu');
        setCell(v, chain[1]!, 0, 'zhu');
        setCell(v, chain[2]!, 0, 'zhu');
        setCell(v, chain[0]!, 1, 'zhu');
        setCell(v, chain[0]!, 2, 'zhu');
        setCell(v, chain[2]!, 1, 'zhu');
        setCell(v, chain[2]!, 2, 'zhu');
        setCell(v, chain[1]!, 2, 'zhu');
      }
      return v;
    },
  },
  {
    id: 'tower',
    title: '凌云高阁',
    category: 'landmark',
    categoryLabel: '地标',
    recipeHint: '在单格石台基上连续向上叠满 4 层以上，自动升起宝顶重檐高阁。',
    lore: '水乡望楼与文昌阁，登高可览烟波画桥，亦为全镇天际线之眼。',
    matches: (s) => s.features.some((f) => f.kind === 'tower'),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      const c = findCenterQuad(grid);
      for (let y = 0; y <= 4; y++) {
        setCell(v, c, y, 'qing');
      }
      return v;
    },
  },
  {
    id: 'pond',
    title: '围水荷池',
    category: 'water',
    categoryLabel: '临水',
    recipeHint: '用石台基或房屋把一格空水面四面围合，自动成一汪静谧小池。',
    lore: '引活水入宅隅，四面粉墙映影，雨落时涟漪叠翠。',
    matches: (s) => s.features.some((f) => f.kind === 'pond'),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      const { ring } = getCrossCluster(grid, findCenterQuad(grid));
      for (const id of ring) {
        setCell(v, id, 0, 'fen');
      }
      return v;
    },
  },
  {
    id: 'courtyard_yard',
    title: '四合天井院',
    category: 'landmark',
    categoryLabel: '地标',
    recipeHint: '中间留一格空石台基、四面皆建房屋围合，院心自动生出一株庭院小树。',
    lore: '四水归堂、树影婆娑，是江南大户人家藏风纳气的静院。',
    matches: (s) =>
      s.features.some((f) => f.kind === 'courtyard_yard') ||
      s.roofs.some((r) => r.kind === 'courtyard'),
    buildRecipe: (grid) => {
      const v: VoxelGrid = new Map();
      const c = findCenterQuad(grid);
      const { ring } = getCrossCluster(grid, c);
      setCell(v, c, 0, 'fen');
      for (const id of ring) {
        setCell(v, id, 0, 'fen');
        setCell(v, id, 1, 'fen');
      }
      // 补齐邻域确保小格不漏边
      if (ring.length < 4) {
        for (const id of getCompactCluster(grid, c, 9)) {
          if (id === c) continue;
          setCell(v, id, 0, 'fen');
          setCell(v, id, 1, 'fen');
        }
      }
      return v;
    },
  },
];

function resolveDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis) {
      return (globalThis as unknown as { localStorage?: StorageLike }).localStorage ?? null;
    }
  } catch {
    return null;
  }
  return null;
}

export class AlmanacCollector {
  private readonly storage: StorageLike | null;
  private readonly unlocked = new Set<string>();
  private inHandDepth = 0;

  constructor(storage?: StorageLike | null) {
    this.storage = storage === undefined ? resolveDefaultStorage() : storage;
    this.load();
  }

  private load(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(ALMANAC_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { v?: number; unlocked?: unknown };
      if (parsed && parsed.v === 1 && Array.isArray(parsed.unlocked)) {
        for (const id of parsed.unlocked) {
          if (typeof id === 'string') this.unlocked.add(id);
        }
      }
    } catch {
      // 忽略损坏存储
    }
  }

  private persist(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(
        ALMANAC_STORAGE_KEY,
        JSON.stringify({ v: 1, unlocked: Array.from(this.unlocked) }),
      );
    } catch {
      // 忽略写入受限
    }
  }

  public getUnlockedIds(): string[] {
    return Array.from(this.unlocked);
  }

  public isUnlocked(id: string): boolean {
    return this.unlocked.has(id);
  }

  /**
   * 标记当前执行的是玩家亲手建造操作；只有 `hand()` 内部引发的新骨架变化才会触发图鉴解锁。
   */
  public hand<T>(fn: () => T): T {
    this.inHandDepth++;
    try {
      return fn();
    } finally {
      this.inHandDepth--;
    }
  }

  /**
   * 检查骨架中是否存在新达成的图鉴项；仅在 `hand()` 或显式 `fromPlayerEdit=true` 时记录并返回新解锁项。
   */
  public observeSkeleton(skeleton: Skeleton, fromPlayerEdit = false): AlmanacEntry[] {
    if (!fromPlayerEdit && this.inHandDepth <= 0) return [];
    const newlyUnlocked: AlmanacEntry[] = [];
    for (const entry of ALMANAC_ENTRIES) {
      if (this.unlocked.has(entry.id)) continue;
      if (entry.matches(skeleton)) {
        this.unlocked.add(entry.id);
        newlyUnlocked.push(entry);
      }
    }
    if (newlyUnlocked.length > 0) {
      this.persist();
    }
    return newlyUnlocked;
  }

  public reset(): void {
    this.unlocked.clear();
    this.persist();
  }
}
