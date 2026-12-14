import { coordKey, inBounds, type VoxelGrid } from './gridLogic';
import { DEFAULT_INFINITE_GRID_CHUNKS, findQuadAtPoint } from './quadGrid';
import {
  CANONICAL_PALETTE_IDS,
  GARDEN_KINDS,
  type GardenKind,
  type IrregularQuadGrid,
  type PaletteId,
  type VoxelData,
} from './types';

export const ISLAND_SAVE_VERSION = 4 as const;
const LEGACY_ISLAND_SAVE_VERSIONS = [2, 3] as const;
export const DEFAULT_STORAGE_KEY = 'pocket_jiangnan_island_v2';

const VALID_PALETTES = new Set<PaletteId>([
  ...CANONICAL_PALETTE_IDS,
  'ink',
  'wood',
  'slate',
]);
const VALID_GARDENS = new Set<GardenKind>(GARDEN_KINDS);

export interface SerializedVoxelMeta {
  g?: GardenKind;
  p?: 1;
  v?: number;
}

export type SerializedVoxelTuple =
  | [number, number, PaletteId]
  | [number, number, PaletteId, SerializedVoxelMeta];

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface IslandSavePayload {
  version: typeof ISLAND_SAVE_VERSION;
  seed: number;
  chunks: string[];
  /** 时辰 0..1（晨 0 -> 午 0.33 -> 暮 0.67 -> 夜 1）；旧存档缺省时默认 0（晨） */
  timeOfDay?: number;
  /** 规范化升序排列的体素元组：[quadId, y, palette, meta?] */
  voxels: SerializedVoxelTuple[];
}

export interface LoadedIsland {
  version: (typeof LEGACY_ISLAND_SAVE_VERSIONS)[number] | typeof ISLAND_SAVE_VERSION;
  seed: number;
  chunks: string[];
  timeOfDay: number;
  voxels: VoxelGrid;
}

function clampTimeOfDay(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.round(Math.min(1, Math.max(0, value)) * 1000) / 1000;
}

export function remapLegacyIsland(
  loaded: LoadedIsland,
  legacyGrid: IrregularQuadGrid,
  currentGrid: IrregularQuadGrid,
): VoxelGrid {
  if (loaded.version === ISLAND_SAVE_VERSION) return loaded.voxels;

  const remapped: VoxelGrid = new Map();
  for (const voxel of loaded.voxels.values()) {
    const oldQuad = legacyGrid.quads[voxel.quadId];
    if (!oldQuad) continue;
    const currentQuad = findQuadAtPoint(currentGrid, oldQuad.center.x, oldQuad.center.z);
    if (!currentQuad) continue;
    const migrated = { ...voxel, quadId: currentQuad.id };
    remapped.set(coordKey(currentQuad.id, voxel.y), migrated);
  }
  return remapped;
}

/**
 * 将体素岛确定性序列化为紧凑文本（按 quadId, y 升序排列）。
 */
export function serializeIsland(
  voxels: VoxelGrid,
  seed: number,
  chunks: readonly string[] = DEFAULT_INFINITE_GRID_CHUNKS,
  timeOfDay = 0,
): string {
  const list = Array.from(voxels.values()).sort((a, b) =>
    a.quadId !== b.quadId ? a.quadId - b.quadId : a.y - b.y,
  );
  const payload: IslandSavePayload = {
    version: ISLAND_SAVE_VERSION,
    seed: Math.trunc(seed),
    chunks: [...chunks],
    timeOfDay: clampTimeOfDay(timeOfDay),
    voxels: list.map((v): SerializedVoxelTuple => {
      const meta: SerializedVoxelMeta = {};
      let hasMeta = false;
      if (v.garden && VALID_GARDENS.has(v.garden)) {
        meta.g = v.garden;
        hasMeta = true;
      }
      if (v.path) {
        meta.p = 1;
        hasMeta = true;
      }
      if (v.variant !== undefined && v.variant > 0) {
        meta.v = Math.trunc(v.variant) & 3;
        hasMeta = true;
      }
      return hasMeta ? [v.quadId, v.y, v.palette, meta] : [v.quadId, v.y, v.palette];
    }),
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

  const obj = parsed as Partial<Omit<IslandSavePayload, 'version'>> & { version?: number };
  if (
    obj.version !== 2 &&
    obj.version !== 3 &&
    obj.version !== ISLAND_SAVE_VERSION
  ) {
    throw new Error(`不支持的岛屿存档版本：${String(obj.version)}`);
  }
  if (typeof obj.seed !== 'number' || !Number.isFinite(obj.seed)) {
    throw new Error('无效的岛屿存档：缺少合法的 seed');
  }
  if (!Array.isArray(obj.voxels)) {
    throw new Error('无效的岛屿存档：voxels 必须是数组');
  }
  const chunks: string[] = [];
  if (obj.version === ISLAND_SAVE_VERSION) {
    if (!Array.isArray(obj.chunks)) {
      throw new Error('无效的岛屿存档：chunks 必须是数组');
    }
    for (const chunk of obj.chunks) {
      if (typeof chunk !== 'string' || !/^-?\d+,-?\d+$/.test(chunk)) {
        throw new Error('无效的岛屿存档：chunk 坐标格式错误');
      }
      const [x, z] = chunk.split(',').map(Number);
      if (!Number.isSafeInteger(x) || !Number.isSafeInteger(z)) {
        throw new Error('无效的岛屿存档：chunk 坐标超出范围');
      }
      chunks.push(chunk);
    }
  } else {
    chunks.push(...DEFAULT_INFINITE_GRID_CHUNKS);
  }

  const voxels: VoxelGrid = new Map();
  for (const item of obj.voxels) {
    if (!Array.isArray(item) || item.length < 3) {
      throw new Error('无效的岛屿存档：体素条目格式错误');
    }
    const [quadId, y, palette, rawMeta] = item;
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
    if (rawMeta && typeof rawMeta === 'object') {
      const m = rawMeta as SerializedVoxelMeta;
      if (typeof m.g === 'string' && VALID_GARDENS.has(m.g as GardenKind)) {
        data.garden = m.g as GardenKind;
      }
      if (m.p === 1) {
        data.path = true;
      }
      if (typeof m.v === 'number' && Number.isInteger(m.v) && m.v > 0 && m.v <= 3) {
        data.variant = m.v;
      }
    }
    voxels.set(coordKey(quadId, y), data);
  }

  const timeOfDay =
    obj.timeOfDay === undefined ? 0 : clampTimeOfDay(obj.timeOfDay);

  return {
    version: obj.version,
    seed: Math.trunc(obj.seed),
    chunks,
    timeOfDay,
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
  chunks: readonly string[] = DEFAULT_INFINITE_GRID_CHUNKS,
  timeOfDay = 0,
): boolean {
  const target = storage === undefined ? resolveDefaultStorage() : storage;
  if (!target) return false;
  try {
    target.setItem(key, serializeIsland(voxels, seed, chunks, timeOfDay));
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
