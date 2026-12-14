import { coordKey, type VoxelGrid } from './gridLogic';
import type { PaletteId, VoxelData } from './types';

export interface HistoryEntry {
  label: string;
  /** 变更前被覆盖或删除的体素快照 */
  before: VoxelData[];
  /** 变更后新写入的体素快照 */
  after: VoxelData[];
}

export interface AppliedDelta {
  removed: VoxelData[];
  added: VoxelData[];
}

function cloneVoxel(v: VoxelData): VoxelData {
  const cloned: VoxelData = {
    quadId: v.quadId,
    y: v.y,
    palette: v.palette,
    placedAt: v.placedAt,
  };
  if (v.garden !== undefined) cloned.garden = v.garden;
  if (v.path) cloned.path = true;
  if (v.variant !== undefined && v.variant !== 0) cloned.variant = v.variant;
  return cloned;
}

/**
 * 搭建撤销/重做历史栈（默认保留 256 步，满足 docs/03 ≥ 100 步与 G5 200 步全撤销/重做门禁）。
 * 采用正反向差量（before / after）存储，同时支持单块放置、删除与一键清空/重置的可撤销操作。
 */
export class VoxelHistory {
  private readonly maxSteps: number;
  private undoStack: HistoryEntry[] = [];
  private redoStack: HistoryEntry[] = [];

  constructor(maxSteps = 256) {
    this.maxSteps = Math.max(1, maxSteps);
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoCount(): number {
    return this.undoStack.length;
  }

  get redoCount(): number {
    return this.redoStack.length;
  }

  /**
   * 压入一条变更记录并清空重做栈。
   */
  push(entry: HistoryEntry): void {
    if (entry.before.length === 0 && entry.after.length === 0) {
      return;
    }
    this.undoStack.push({
      label: entry.label,
      before: entry.before.map(cloneVoxel),
      after: entry.after.map(cloneVoxel),
    });
    if (this.undoStack.length > this.maxSteps) {
      this.undoStack.shift();
    }
    this.redoStack = [];
  }

  /**
   * 记录单块放置操作（假设该位置原为空或已有旧块）。
   */
  recordPlace(
    quadId: number,
    y: number,
    palette: PaletteId,
    placedAt = 0,
    prevVoxel?: VoxelData,
  ): void {
    this.push({
      label: 'place',
      before: prevVoxel ? [prevVoxel] : [],
      after: [{ quadId, y, palette, placedAt }],
    });
  }

  /**
   * 记录单块删除操作。
   */
  recordRemove(removedVoxel: VoxelData): void {
    this.push({
      label: 'remove',
      before: [removedVoxel],
      after: [],
    });
  }

  /**
   * 记录「清空全岛」操作（支持一键撤销恢复全部体素）。
   */
  recordClear(previousVoxels: VoxelGrid): void {
    if (previousVoxels.size === 0) return;
    const snapshot = Array.from(previousVoxels.values());
    this.push({
      label: 'clear',
      before: snapshot,
      after: [],
    });
  }

  /**
   * 撤销最近一步，直接回写到 voxels 并返回实际发生的差量。
   */
  undo(voxels: VoxelGrid): AppliedDelta | null {
    const entry = this.undoStack.pop();
    if (!entry) return null;

    const removed: VoxelData[] = [];
    const added: VoxelData[] = [];

    for (const v of entry.after) {
      const key = coordKey(v.quadId, v.y);
      const existing = voxels.get(key);
      if (existing) {
        removed.push(cloneVoxel(existing));
        voxels.delete(key);
      }
    }

    for (const v of entry.before) {
      const cloned = cloneVoxel(v);
      voxels.set(coordKey(cloned.quadId, cloned.y), cloned);
      added.push(cloned);
    }

    this.redoStack.push(entry);
    return { removed, added };
  }

  /**
   * 重做最近撤销的一步，直接回写到 voxels 并返回实际发生的差量。
   */
  redo(voxels: VoxelGrid): AppliedDelta | null {
    const entry = this.redoStack.pop();
    if (!entry) return null;

    const removed: VoxelData[] = [];
    const added: VoxelData[] = [];

    for (const v of entry.before) {
      const key = coordKey(v.quadId, v.y);
      const existing = voxels.get(key);
      if (existing) {
        removed.push(cloneVoxel(existing));
        voxels.delete(key);
      }
    }

    for (const v of entry.after) {
      const cloned = cloneVoxel(v);
      voxels.set(coordKey(cloned.quadId, cloned.y), cloned);
      added.push(cloned);
    }

    this.undoStack.push(entry);
    return { removed, added };
  }

  /**
   * 清空历史栈。
   */
  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}
