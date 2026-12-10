import type { IrregularQuadGrid, VoxelData } from './types';
import type { VoxelGrid } from './gridLogic';

/**
 * 「看一座江南自己长出来」分帧生长动画回放器（移植自 littlecity.io src/ui/growth.ts，零 DOM 依赖）：
 * - 按层高（石台基 y=0 -> 底层屋 y=1 -> 高阁 y=2..6）并由岛心向外有序排序，让水乡层层落墨长出；
 * - 遵守单帧时间预算（budgetMs）与每帧最大投放数（perFrame），在软渲染或移动端不卡顿；
 * - 生长期间节流次要置景刷新（`isDressingDue`），支持随时一键 `skip()` 立即落成。
 */

export const GROWTH_DEFAULT_RATE = 26; // 每秒落块数
export const GROWTH_DEFAULT_PER_FRAME = 4;
export const GROWTH_DEFAULT_BUDGET_MS = 8;
export const DRESS_WHILE_GROWING_MS = 280;

export interface GrowthTickResult {
  placed: VoxelData[];
  done: boolean;
  progress: number;
  dressNow: boolean;
}

/**
 * 确定性排序：先铺石台基（y = 0 由心向外），再依次起 1..6 层屋宇与高阁。
 */
export function orderVoxelsForGrowth(grid: IrregularQuadGrid, voxels: VoxelGrid): VoxelData[] {
  const list = Array.from(voxels.values());
  if (list.length <= 1) return list;

  let sumX = 0;
  let sumZ = 0;
  let count = 0;
  for (const v of list) {
    const q = grid.quads[v.quadId];
    if (!q) continue;
    sumX += q.center.x;
    sumZ += q.center.z;
    count++;
  }
  const cx = count > 0 ? sumX / count : 0;
  const cz = count > 0 ? sumZ / count : 0;

  return list.sort((a, b) => {
    if (a.y !== b.y) return a.y - b.y;
    const qa = grid.quads[a.quadId];
    const qb = grid.quads[b.quadId];
    const da = qa ? Math.hypot(qa.center.x - cx, qa.center.z - cz) : a.quadId;
    const db = qb ? Math.hypot(qb.center.x - cx, qb.center.z - cz) : b.quadId;
    if (Math.abs(da - db) > 0.05) return da - db;
    return a.quadId - b.quadId;
  });
}

export function isDressingDue(
  nowMs: number,
  lastDressedMs: number,
  growing: boolean,
  lastCostMs = 0,
): boolean {
  if (!growing) return true;
  const interval = Math.max(DRESS_WHILE_GROWING_MS, Math.min(600, lastCostMs * 3));
  return nowMs - lastDressedMs >= interval;
}

export class TownGrowthPlayer {
  private queue: VoxelData[] = [];
  private cursor = 0;
  private accumulator = 0;
  private lastTickMs: number | null = null;
  private lastDressedMs = 0;
  private readonly rate: number;
  private readonly perFrame: number;
  private readonly budgetMs: number;
  private readonly clock: () => number;

  constructor(options?: {
    rate?: number;
    perFrame?: number;
    budgetMs?: number;
    clock?: () => number;
  }) {
    this.rate = options?.rate ?? GROWTH_DEFAULT_RATE;
    this.perFrame = options?.perFrame ?? GROWTH_DEFAULT_PER_FRAME;
    this.budgetMs = options?.budgetMs ?? GROWTH_DEFAULT_BUDGET_MS;
    this.clock = options?.clock ?? (() => performance.now());
  }

  public get active(): boolean {
    return this.cursor < this.queue.length;
  }

  public get total(): number {
    return this.queue.length;
  }

  public get remaining(): number {
    return Math.max(0, this.queue.length - this.cursor);
  }

  public get progress(): number {
    if (this.queue.length === 0) return 1;
    return Math.min(1, this.cursor / this.queue.length);
  }

  public start(orderedVoxels: readonly VoxelData[]): void {
    this.queue = orderedVoxels.map((v) => ({ ...v }));
    this.cursor = 0;
    this.accumulator = 1; // 首帧即落第一块，零延迟反馈
    this.lastTickMs = null;
    this.lastDressedMs = 0;
  }

  public tick(nowMs = this.clock(), onEach?: (voxel: VoxelData) => void, lastDressCostMs = 0): GrowthTickResult {
    if (!this.active) {
      return { placed: [], done: true, progress: 1, dressNow: false };
    }

    if (this.lastTickMs !== null) {
      const dtSec = Math.min(0.15, Math.max(0, (nowMs - this.lastTickMs) / 1000));
      this.accumulator += dtSec * this.rate;
    }
    this.lastTickMs = nowMs;

    const due = Math.min(this.perFrame, Math.floor(this.accumulator), this.remaining);
    const placed: VoxelData[] = [];
    const startClock = this.clock();

    for (let i = 0; i < due; i++) {
      const voxel = this.queue[this.cursor++]!;
      this.accumulator = Math.max(0, this.accumulator - 1);
      onEach?.(voxel);
      placed.push(voxel);
      if (i + 1 < due && this.clock() - startClock >= this.budgetMs) {
        break;
      }
    }

    const done = !this.active;
    const dressNow =
      done || (placed.length > 0 && isDressingDue(nowMs, this.lastDressedMs, true, lastDressCostMs));
    if (dressNow) {
      this.lastDressedMs = nowMs;
    }

    return {
      placed,
      done,
      progress: this.progress,
      dressNow,
    };
  }

  /** 立即释放所有剩余体素并结束生长动画 */
  public skip(): VoxelData[] {
    if (!this.active) return [];
    const rest = this.queue.slice(this.cursor);
    this.cursor = this.queue.length;
    this.accumulator = 0;
    return rest;
  }

  /** 停在当前已长成的进度，不再继续落块 */
  public stop(): void {
    this.queue = [];
    this.cursor = 0;
    this.accumulator = 0;
    this.lastTickMs = null;
  }
}
