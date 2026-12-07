import { coordKey, inBounds, type VoxelGrid } from './gridLogic';
import { CANONICAL_PALETTE_IDS, type IrregularQuadGrid, type PaletteId, type VoxelData } from './types';

export const ISLAND_SAVE_VERSION = 2 as const;
export const DEFAULT_STORAGE_KEY = 'pocket_jiangnan_island_v2';

const VALID_PALETTES = new Set<PaletteId>([
  ...CANONICAL_PALETTE_IDS,
  'ink',
  'wood',
  'slate',
]);

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface IslandSavePayload {
  version: typeof ISLAND_SAVE_VERSION;
  seed: number;
  /** 规范化升序排列的体素元组：[quadId, y, palette] */
  voxels: Array<[number, number, PaletteId]>;
}

export interface LoadedIsland {
  seed: number;
  voxels: VoxelGrid;
}

/**
 * 将体素岛确定性序列化为紧凑文本（按 quadId, y 升序排列）。
 */
export function serializeIsland(voxels: VoxelGrid, seed: number): string {
  const list = Array.from(voxels.values()).sort((a, b) =>
    a.quadId !== b.quadId ? a.quadId - b.quadId : a.y - b.y,
  );
  const payload: IslandSavePayload = {
    version: ISLAND_SAVE_VERSION,
    seed: Math.trunc(seed),
    voxels: list.map((v) => [v.quadId, v.y, v.palette]),
  };
  return JSON.stringify(payload);
}

/**
 * 从导出文本反序列化为体素岛；若传入 grid，会过滤越界体素。
 */
export function deserializeIsland(text: string, grid?: IrregularQuadGrid): LoadedIsland {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    throw new Error('无效的岛屿存档文本：JSON 解析失败');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('无效的岛屿存档文本：根节点不是对象');
  }

  const obj = parsed as Partial<IslandSavePayload>;
  if (obj.version !== ISLAND_SAVE_VERSION) {
    throw new Error(`不支持的岛屿存档版本：${String(obj.version)}`);
  }
  if (typeof obj.seed !== 'number' || !Number.isFinite(obj.seed)) {
    throw new Error('无效的岛屿存档：缺少合法的 seed');
  }
  if (!Array.isArray(obj.voxels)) {
    throw new Error('无效的岛屿存档：voxels 必须是数组');
  }

  const voxels: VoxelGrid = new Map();
  for (const item of obj.voxels) {
    if (!Array.isArray(item) || item.length < 3) {
      throw new Error('无效的岛屿存档：体素条目格式错误');
    }
    const [quadId, y, palette] = item;
    if (
      typeof quadId !== 'number' ||
      !Number.isInteger(quadId) ||
      quadId < 0 ||
      typeof y !== 'number' ||
      !Number.isInteger(y) ||
      y < 0 ||
      !VALID_PALETTES.has(palette as PaletteId)
    ) {
      throw new Error('无效的岛屿存档：体素坐标或色板非法');
    }
    if (grid && !inBounds(grid, quadId, y)) {
      continue;
    }
    const data: VoxelData = {
      quadId,
      y,
      palette: palette as PaletteId,
      placedAt: 0,
    };
    voxels.set(coordKey(quadId, y), data);
  }

  return {
    seed: Math.trunc(obj.seed),
    voxels,
  };
}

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

/**
 * 将当前岛屿自动保存到 localStorage（或自定义 StorageLike）。
 */
export function saveIslandToStorage(
  voxels: VoxelGrid,
  seed: number,
  storage?: StorageLike | null,
  key = DEFAULT_STORAGE_KEY,
): boolean {
  const target = storage === undefined ? resolveDefaultStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(key, serializeIsland(voxels, seed));
    return true;
  } catch {
    return false;
  }
}

/**
 * 从 localStorage（或自定义 StorageLike）恢复岛屿存档；无存档或损坏时返回 null。
 */
export function loadIslandFromStorage(
  grid?: IrregularQuadGrid,
  storage?: StorageLike | null,
  key = DEFAULT_STORAGE_KEY,
): LoadedIsland | null {
  const target = storage === undefined ? resolveDefaultStorage() : storage;
  if (!target) return null;
  try {
    const raw = target.getItem(key);
    if (!raw) return null;
    return deserializeIsland(raw, grid);
  } catch {
    return null;
  }
}

/**
 * 清除持久化存档。
 */
export function clearIslandStorage(
  storage?: StorageLike | null,
  key = DEFAULT_STORAGE_KEY,
): void {
  const target = storage === undefined ? resolveDefaultStorage() : storage;
  if (!target) return;
  try {
    target.removeItem(key);
  } catch {
    // 忽略存储不可用异常
  }
}
