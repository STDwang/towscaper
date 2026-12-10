/**
 * 自适应画质调度器与分帧重建预算工具（移植自 littlecity.io src/render/quality.ts + rebuild-budget.ts）：
 * - 按 GPU/软渲染特征选取初始档位，随后以 2 秒滑动窗口监控真实帧时；
 * - 自动过滤后台切页长暂停（> 250ms）与换档稳定期（1500ms），避免画面抖动来回切档；
 * - 提供 `buildWithin` 毫秒预算批处理与 `sameKeySequence` 脏检查跳过重复几何重建。
 */

export interface QualityTier {
  id: 'high' | 'balanced' | 'lite';
  label: string;
  maxPixelRatio: number;
  inkScale: number;
  shadowEnabled: boolean;
}

export const QUALITY_TIERS: readonly QualityTier[] = [
  { id: 'high', label: '精细', maxPixelRatio: 2.0, inkScale: 1.5, shadowEnabled: true },
  { id: 'balanced', label: '平衡', maxPixelRatio: 1.5, inkScale: 1.25, shadowEnabled: true },
  { id: 'lite', label: '流畅', maxPixelRatio: 1.0, inkScale: 1.0, shadowEnabled: false },
] as const;

export const GOVERNOR_CONFIG = {
  windowMs: 2000,
  settleMs: 1500,
  pauseThresholdMs: 250,
  downgradeFrameMs: 26, // 低于 ~38 fps 降档
  upgradeFrameMs: 15, // 持续高于 ~66 fps 升档
  upgradeConsecutiveWindows: 2,
} as const;

const SOFTWARE_GPU_RE = /swiftshader|llvmpipe|software|angle.*basic|microsoft basic render/i;
const WEAK_GPU_RE = /intel.*hd|uhd\s*6\d\d|mali-[gt][0-6]|adreno\s*[2-5]\d\d|powervr/i;

export interface DeviceProfile {
  gpuRenderer: string;
  isSoftwareGl?: boolean;
  deviceMemoryGb?: number;
}

export function detectInitialQualityIndex(profile: DeviceProfile): number {
  if (profile.isSoftwareGl || SOFTWARE_GPU_RE.test(profile.gpuRenderer)) {
    return QUALITY_TIERS.length - 1;
  }
  if (
    WEAK_GPU_RE.test(profile.gpuRenderer) ||
    (profile.deviceMemoryGb !== undefined && profile.deviceMemoryGb <= 2)
  ) {
    return 1;
  }
  return 0;
}

export class QualityGovernor {
  private tierIndex: number;
  private readonly locked: boolean;
  private settleUntilMs = 0;
  private windowStartMs = 0;
  private frameSumMs = 0;
  private frameCount = 0;
  private pauseCount = 0;
  private fastWindows = 0;

  constructor(initialIndex: number, options?: { locked?: boolean; nowMs?: number }) {
    this.tierIndex = Math.max(0, Math.min(QUALITY_TIERS.length - 1, Math.trunc(initialIndex)));
    this.locked = Boolean(options?.locked);
    const now = options?.nowMs ?? 0;
    this.settleUntilMs = now + GOVERNOR_CONFIG.settleMs;
    this.windowStartMs = this.settleUntilMs;
  }

  public getTierIndex(): number {
    return this.tierIndex;
  }

  public getTier(): QualityTier {
    return QUALITY_TIERS[this.tierIndex]!;
  }

  /**
   * 喂入一帧耗时；若发生档位切换则返回新档位，否则返回 null。
   */
  public recordFrame(frameMs: number, nowMs: number): QualityTier | null {
    if (this.locked || !Number.isFinite(frameMs) || frameMs <= 0) return null;
    if (nowMs < this.settleUntilMs) return null;

    if (frameMs > GOVERNOR_CONFIG.pauseThresholdMs) {
      this.pauseCount++;
    } else {
      this.frameSumMs += frameMs;
      this.frameCount++;
    }

    if (nowMs - this.windowStartMs < GOVERNOR_CONFIG.windowMs) {
      return null;
    }

    const totalSamples = this.frameCount + this.pauseCount;
    const avgMs = this.frameCount > 0 ? this.frameSumMs / this.frameCount : GOVERNOR_CONFIG.downgradeFrameMs + 1;
    const mostlyPaused = totalSamples > 0 && this.pauseCount > totalSamples * 0.5;

    this.windowStartMs = nowMs;
    this.frameSumMs = 0;
    this.frameCount = 0;
    this.pauseCount = 0;

    if (mostlyPaused) return null;

    if (avgMs > GOVERNOR_CONFIG.downgradeFrameMs && this.tierIndex < QUALITY_TIERS.length - 1) {
      this.tierIndex++;
      this.fastWindows = 0;
      this.settleUntilMs = nowMs + GOVERNOR_CONFIG.settleMs;
      this.windowStartMs = this.settleUntilMs;
      return this.getTier();
    }

    if (avgMs < GOVERNOR_CONFIG.upgradeFrameMs && this.tierIndex > 0) {
      this.fastWindows++;
      if (this.fastWindows >= GOVERNOR_CONFIG.upgradeConsecutiveWindows) {
        this.tierIndex--;
        this.fastWindows = 0;
        this.settleUntilMs = nowMs + GOVERNOR_CONFIG.settleMs;
        this.windowStartMs = this.settleUntilMs;
        return this.getTier();
      }
    } else {
      this.fastWindows = 0;
    }

    return null;
  }
}

/** 按时间预算顺序构建任务（首项必定执行），返回尚未执行的剩余任务列表 */
export function buildWithin<T>(
  items: readonly T[],
  build: (item: T) => void,
  budgetMs: number,
  clock: () => number = () => performance.now(),
): T[] {
  if (items.length === 0) return [];
  const start = clock();
  for (let i = 0; i < items.length; i++) {
    build(items[i]!);
    if (i + 1 < items.length && clock() - start >= budgetMs) {
      return items.slice(i + 1);
    }
  }
  return [];
}

/** 快速判断两组排序整数键是否完全相同，用于跳过重复重建 */
export function sameKeySequence(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}
