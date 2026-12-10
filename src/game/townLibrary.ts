import { type StorageLike } from './persist';
import { decodeIslandShareCode, encodeIslandShareCode, type ShareIslandPayload } from './shareCodec';
import { DEFAULT_INFINITE_GRID_CHUNKS } from './quadGrid';
import type { VoxelGrid } from './gridLogic';
import type { IrregularQuadGrid } from './types';

/**
 * 「我的江南」多岛画廊与非破坏性存档守护（移植自 littlecity.io app/towns.ts 思路）：
 * - 单条原则：绝不静默覆盖玩家亲手搭建的水乡。
 * - 切换、清空或随机新岛前，先同步把当前有内容的岛屿备份至 PREVIOUS_KEY 并收录进画廊。
 * - 支持自动缩略图、重命名、打开、复制、删除（当前在屏岛屿不可误删）。
 */

export const TOWN_LIBRARY_KEY = 'pocket_jiangnan_library_v1';
export const TOWN_CURRENT_ID_KEY = 'pocket_jiangnan_current_id_v1';
export const TOWN_PREVIOUS_BACKUP_KEY = 'pocket_jiangnan_previous_backup_v1';
export const MAX_SAVED_TOWNS = 24;

export interface SavedTownEntry {
  id: string;
  name: string;
  shareCode: string;
  blockCount: number;
  timeOfDay: number;
  updatedAt: number;
  thumbnail: string | null;
}

interface StoredLibraryPayload {
  version: 1;
  entries: SavedTownEntry[];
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

const DEFAULT_TOWN_NAMES = [
  '烟雨小筑',
  '临水人家',
  '青砖长街',
  '粉墙画桥',
  '枕河茶肆',
  '听雨楼台',
  '乌篷古渡',
  '石桥春晓',
] as const;

export class TownLibraryManager {
  private readonly storage: StorageLike | null;
  private readonly nowFn: () => number;
  private readonly idGenerator: () => string;
  private entries: SavedTownEntry[] = [];
  private currentId: string | null = null;
  private seq = 1;

  constructor(options?: {
    storage?: StorageLike | null;
    now?: () => number;
    newId?: () => string;
  }) {
    this.storage = options?.storage === undefined ? resolveDefaultStorage() : options.storage;
    this.nowFn = options?.now ?? (() => Date.now());
    this.idGenerator =
      options?.newId ??
      (() => `jn-${this.nowFn().toString(36)}-${(this.seq++).toString(36)}`);
    this.hydrate();
  }

  private hydrate(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(TOWN_LIBRARY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoredLibraryPayload>;
        if (parsed && parsed.version === 1 && Array.isArray(parsed.entries)) {
          this.entries = parsed.entries
            .filter(
              (item): item is SavedTownEntry =>
                Boolean(item) &&
                typeof item.id === 'string' &&
                typeof item.name === 'string' &&
                typeof item.shareCode === 'string' &&
                typeof item.blockCount === 'number' &&
                typeof item.updatedAt === 'number',
            )
            .slice(0, MAX_SAVED_TOWNS);
        }
      }
      const savedCurrent = this.storage.getItem(TOWN_CURRENT_ID_KEY);
      if (savedCurrent && this.entries.some((e) => e.id === savedCurrent)) {
        this.currentId = savedCurrent;
      }
      // 若上次切换前留下了同步备份且尚未收录，启动时自动收编，确保零丢档
      const backupRaw = this.storage.getItem(TOWN_PREVIOUS_BACKUP_KEY);
      if (backupRaw) {
        this.storage.removeItem(TOWN_PREVIOUS_BACKUP_KEY);
        const backup = JSON.parse(backupRaw) as Partial<SavedTownEntry>;
        if (
          backup &&
          typeof backup.shareCode === 'string' &&
          typeof backup.blockCount === 'number' &&
          backup.blockCount > 0 &&
          !this.entries.some((e) => e.shareCode === backup.shareCode)
        ) {
          this.entries.unshift({
            id: typeof backup.id === 'string' ? backup.id : this.idGenerator(),
            name: typeof backup.name === 'string' ? backup.name : this.pickDefaultName(),
            shareCode: backup.shareCode,
            blockCount: backup.blockCount,
            timeOfDay: typeof backup.timeOfDay === 'number' ? backup.timeOfDay : 0,
            updatedAt: typeof backup.updatedAt === 'number' ? backup.updatedAt : this.nowFn(),
            thumbnail: typeof backup.thumbnail === 'string' ? backup.thumbnail : null,
          });
          this.trimAndPersist();
        }
      }
    } catch {
      this.entries = [];
    }
  }

  private pickDefaultName(): string {
    const idx = this.entries.length % DEFAULT_TOWN_NAMES.length;
    const base = DEFAULT_TOWN_NAMES[idx]!;
    const suffix = this.entries.length >= DEFAULT_TOWN_NAMES.length ? `·${this.entries.length + 1}` : '';
    return `${base}${suffix}`;
  }

  private trimAndPersist(): void {
    this.entries.sort((a, b) => b.updatedAt - a.updatedAt);
    if (this.entries.length > MAX_SAVED_TOWNS) {
      this.entries.length = MAX_SAVED_TOWNS;
    }
    if (!this.storage) return;
    try {
      const payload: StoredLibraryPayload = { version: 1, entries: this.entries };
      this.storage.setItem(TOWN_LIBRARY_KEY, JSON.stringify(payload));
      if (this.currentId) {
        this.storage.setItem(TOWN_CURRENT_ID_KEY, this.currentId);
      } else {
        this.storage.removeItem(TOWN_CURRENT_ID_KEY);
      }
    } catch {
      // 存储满时去掉旧条目缩略图重试，保住建城数据本身
      for (let i = this.entries.length - 1; i >= 0; i--) {
        if (this.entries[i]!.thumbnail) {
          this.entries[i]!.thumbnail = null;
          try {
            this.storage.setItem(
              TOWN_LIBRARY_KEY,
              JSON.stringify({ version: 1, entries: this.entries }),
            );
            return;
          } catch {
            // 继续释放缩略图
          }
        }
      }
    }
  }

  public getCurrentId(): string | null {
    return this.currentId;
  }

  public list(): SavedTownEntry[] {
    return this.entries.map((e) => ({ ...e }));
  }

  /**
   * 同步把当前在屏水乡收录或更新至画廊；若传入 forceNew=true 则另存为新卷。
   */
  public saveCurrent(
    voxels: VoxelGrid,
    seed: number,
    chunks: readonly string[] = DEFAULT_INFINITE_GRID_CHUNKS,
    timeOfDay = 0,
    options?: { name?: string; thumbnail?: string | null; forceNew?: boolean },
  ): SavedTownEntry | null {
    if (voxels.size === 0) return null;
    const shareCode = encodeIslandShareCode(voxels, seed, chunks, timeOfDay);
    const now = this.nowFn();
    const existing =
      !options?.forceNew && this.currentId
        ? this.entries.find((e) => e.id === this.currentId)
        : undefined;

    if (existing) {
      existing.shareCode = shareCode;
      existing.blockCount = voxels.size;
      existing.timeOfDay = timeOfDay;
      existing.updatedAt = now;
      if (options?.name && options.name.trim()) existing.name = options.name.trim();
      if (options?.thumbnail !== undefined) existing.thumbnail = options.thumbnail;
      this.trimAndPersist();
      return { ...existing };
    }

    const entry: SavedTownEntry = {
      id: this.idGenerator(),
      name: options?.name?.trim() || this.pickDefaultName(),
      shareCode,
      blockCount: voxels.size,
      timeOfDay,
      updatedAt: now,
      thumbnail: options?.thumbnail ?? null,
    };
    this.entries.unshift(entry);
    this.currentId = entry.id;
    this.trimAndPersist();
    return { ...entry };
  }

  /**
   * 切换/清空/随机新岛前调用：先同步备份旧城并脱离当前卷号，保证旧作永不丢失。
   */
  public backupAndDetach(
    voxels: VoxelGrid,
    seed: number,
    chunks: readonly string[] = DEFAULT_INFINITE_GRID_CHUNKS,
    timeOfDay = 0,
    thumbnail: string | null = null,
  ): void {
    if (voxels.size > 0) {
      const saved = this.saveCurrent(voxels, seed, chunks, timeOfDay, { thumbnail });
      if (saved && this.storage) {
        try {
          this.storage.setItem(TOWN_PREVIOUS_BACKUP_KEY, JSON.stringify(saved));
        } catch {
          // 忽略备份写入受限
        }
      }
    }
    this.currentId = null;
    this.trimAndPersist();
  }

  public updateThumbnail(thumbnail: string): void {
    if (!this.currentId) return;
    const target = this.entries.find((e) => e.id === this.currentId);
    if (!target) return;
    target.thumbnail = thumbnail;
    this.trimAndPersist();
  }

  public open(id: string, grid?: IrregularQuadGrid): { entry: SavedTownEntry; payload: ShareIslandPayload } | null {
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) return null;
    const payload = decodeIslandShareCode(entry.shareCode, grid);
    this.currentId = entry.id;
    entry.updatedAt = this.nowFn();
    this.trimAndPersist();
    return { entry: { ...entry }, payload };
  }

  public rename(id: string, name: string): boolean {
    const clean = name.trim().slice(0, 24);
    if (!clean) return false;
    const entry = this.entries.find((e) => e.id === id);
    if (!entry) return false;
    entry.name = clean;
    this.trimAndPersist();
    return true;
  }

  public remove(id: string): boolean {
    // 保护当前正在编辑的岛屿，避免误删
    if (id === this.currentId) return false;
    const index = this.entries.findIndex((e) => e.id === id);
    if (index < 0) return false;
    this.entries.splice(index, 1);
    this.trimAndPersist();
    return true;
  }
}
