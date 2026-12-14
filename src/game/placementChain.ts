import { LAYER_HEIGHT, PLINTH_HEIGHT } from '../skeleton/constants';
import type { LifeProp, LifePropKind } from '../skeleton/props';
import type { Skeleton, Vec3 } from '../skeleton/types';

/** S6 落块反馈链固定节奏常量（确定性，严禁随机抖动破坏时序） */
export const PROP_SPROUT_DELAY_SEC = 0.5;
export const PROP_SPROUT_DURATION_SEC = 0.34;
export const WINDOW_FLASH_DELAY_SEC = 0.14;
export const WINDOW_FLASH_DURATION_SEC = 0.8;

/** 快速连点防堆积硬上限：严禁连点时堆出几十个并发动画 */
export const MAX_ACTIVE_WINDOW_FLASHES = 4;
export const MAX_ACTIVE_PROP_SPROUTS = 6;
export const MAX_ACTIVE_CELL_ANIMS = 12;
export const MAX_ACTIVE_PULSES = 6;

export interface WindowFlashEntry {
  key: string;
  target: Vec3;
  startTime: number;
  duration: number;
}

export interface PropSproutEntry {
  key: string;
  kind: LifePropKind;
  pos: Vec3;
  sproutStartTime: number;
  duration: number;
}

export interface WindowFlashSample {
  x: number;
  y: number;
  z: number;
  intensity: number;
}

export interface PlacementChainInput {
  now: number;
  placedCenter: Vec3;
  placedQuadId: number;
  skeleton: Skeleton;
  prevProps: readonly LifeProp[];
  nextProps: readonly LifeProp[];
  startledBirdsCount: number;
}

export interface PlacementChainOutcome {
  startledBirdsCount: number;
  windowFlashTarget: Vec3 | null;
  sproutedProps: LifeProp[];
}

export interface PlacementChainDiagnostics {
  triggeredChains: number;
  birdStartleChains: number;
  windowFlashChains: number;
  propSproutChains: number;
  activeWindowFlashes: number;
  activePropSprouts: number;
  peakActiveFlashes: number;
  peakActiveSprouts: number;
  lastFlashTarget: Vec3 | null;
  lastSproutKind: LifePropKind | null;
  lastSproutKey: string | null;
  lastSproutStartTime: number | null;
}

/** 稳定且确定性的生活小物唯一键（按 2.5cm 量化坐标） */
export function lifePropKey(prop: Pick<LifeProp, 'kind' | 'pos'>): string {
  return `${prop.kind}:${Math.round(prop.pos.x * 40)},${Math.round(prop.pos.y * 40)},${Math.round(prop.pos.z * 40)}`;
}

/**
 * S6 邻窗轻亮包络曲线（t = now - startTime）：
 * - 0.00..0.18s：柔和渐亮（像屋里推窗或点亮一盏小灯）
 * - 0.18..0.44s：暖金稳停（恰与 +0.50s 小物破土交叠呼应）
 * - 0.44..0.80s：缓步淡去（不闪烁、不刺眼）
 */
export function evaluateWindowFlashIntensity(
  elapsedSec: number,
  duration = WINDOW_FLASH_DURATION_SEC,
): number {
  if (elapsedSec <= 0 || elapsedSec >= duration || duration <= 0) return 0;
  const u = elapsedSec / duration;
  if (u < 0.225) {
    const k = u / 0.225;
    return k * k * (3 - 2 * k);
  }
  if (u < 0.55) {
    return 1;
  }
  const k = (u - 0.55) / 0.45;
  return 1 - k * k * (3 - 2 * k);
}

/**
 * 确定性挑选「邻居的窗」目标坐标：
 * - 优先邻近不同体素格（wall.quadId !== placedQuadId）上的可见窗/门/铺面开洞；
 * - 若新建孤岛尚无邻居，则退回本栋刚落成外墙的可见窗/门；
 * - 按 3D 距离升序、再按确定性几何哈希决胜，确保两次求值完全一致。
 */
export function selectNeighborWindowTarget(
  skeleton: Skeleton,
  placedCenter: Vec3,
  placedQuadId: number,
  maxRadius = 4.6,
): Vec3 | null {
  const placedMassIds = new Set<number>();
  for (let i = 0; i < skeleton.masses.length; i++) {
    const mass = skeleton.masses[i];
    for (let j = 0; j < mass.cells.length; j++) {
      if (mass.cells[j].quadId === placedQuadId) {
        placedMassIds.add(mass.id);
        break;
      }
    }
  }

  let bestNeighbor: { pos: Vec3; distSq: number; tie: number } | null = null;
  let bestFallback: { pos: Vec3; distSq: number; tie: number } | null = null;
  const maxDistSq = maxRadius * maxRadius;

  for (let i = 0; i < skeleton.walls.length; i++) {
    const wall = skeleton.walls[i];
    if (wall.opening === 'none') continue;
    if (wall.opening === 'window' && wall.windowVisible === false) continue;
    const len = Math.hypot(wall.b.x - wall.a.x, wall.b.z - wall.a.z);
    if (len < 0.6) continue;

    const midX = (wall.a.x + wall.b.x) * 0.5 + wall.outward.x * 0.02;
    const midZ = (wall.a.z + wall.b.z) * 0.5 + wall.outward.z * 0.02;
    const baseY = Number.isFinite(wall.a.y)
      ? wall.a.y
      : PLINTH_HEIGHT + Math.max(0, wall.level - 1) * LAYER_HEIGHT;
    const openingY =
      wall.opening === 'window'
        ? baseY + 0.47
        : wall.opening === 'shopfront'
          ? baseY + 0.36
          : baseY + 0.29;

    const dx = midX - placedCenter.x;
    const dy = openingY - placedCenter.y;
    const dz = midZ - placedCenter.z;
    const horizDist = Math.hypot(dx, dz);
    const distSq = dx * dx + dy * dy * 0.7 + dz * dz;
    if (distSq > maxDistSq) continue;

    const tie =
      Math.round(midX * 100) * 73856093 +
      Math.round(midZ * 100) * 19349663 +
      wall.level * 83492791 +
      wall.id;
    const candidate = { pos: { x: midX, y: openingY, z: midZ }, distSq, tie };
    // 邻居窗优先：不同体块或水平距离超出本格（>= 0.72）的邻屋开洞
    const isNeighbor = !placedMassIds.has(wall.massId) || horizDist >= 0.72;

    if (isNeighbor) {
      if (
        !bestNeighbor ||
        candidate.distSq < bestNeighbor.distSq - 1e-6 ||
        (Math.abs(candidate.distSq - bestNeighbor.distSq) <= 1e-6 && candidate.tie < bestNeighbor.tie)
      ) {
        bestNeighbor = candidate;
      }
    } else {
      if (
        !bestFallback ||
        candidate.distSq < bestFallback.distSq - 1e-6 ||
        (Math.abs(candidate.distSq - bestFallback.distSq) <= 1e-6 && candidate.tie < bestFallback.tie)
      ) {
        bestFallback = candidate;
      }
    }
  }

  return (bestNeighbor ?? bestFallback)?.pos ?? null;
}

/** 家居「有人搬进来」小物优先权重（越小越优先） */
const SPROUT_KIND_RANK: Readonly<Record<LifePropKind, number>> = {
  potted_plum: 0,
  potted_plant: 1,
  bamboo_chair: 2,
  water_jar: 3,
  drying_rack: 4,
  eave_lantern: 5,
  bench: 6,
  courtyard_tree: 7,
  weeping_willow: 7,
  grass_tuft: 8,
  stone_lantern: 9,
  lotus_cluster: 10,
  boat: 11,
  stone_railing: 12,
  river_lantern: 13,
};

/**
 * 确定性挑选「落块后 0.5 秒长出」的新增生活小物：
 * 严格对比 prevProps 与 nextProps 的确定性键，仅对真正新长出的小物做延迟萌发，
 * 按邻近距离 + 家居烟火优先级稳定排序，最多选取 maxCount 件。
 */
export function selectNewlyGrownProps(
  prevProps: readonly LifeProp[],
  nextProps: readonly LifeProp[],
  placedCenter: Vec3,
  maxCount = 2,
  maxRadius = 7.5,
): LifeProp[] {
  const prevKeys = new Set<string>();
  for (let i = 0; i < prevProps.length; i++) {
    prevKeys.add(lifePropKey(prevProps[i]));
  }

  const maxRadiusSq = maxRadius * maxRadius;
  const candidates: Array<{ prop: LifeProp; key: string; score: number }> = [];
  for (let i = 0; i < nextProps.length; i++) {
    const p = nextProps[i];
    const key = lifePropKey(p);
    if (prevKeys.has(key)) continue;
    const dx = p.pos.x - placedCenter.x;
    const dy = p.pos.y - placedCenter.y;
    const dz = p.pos.z - placedCenter.z;
    const distSq = dx * dx + dy * dy * 0.5 + dz * dz;
    if (distSq > maxRadiusSq) continue;
    const rank = SPROUT_KIND_RANK[p.kind] ?? 10;
    const score = Math.sqrt(distSq) + rank * 0.22;
    candidates.push({ prop: p, key, score });
  }

  candidates.sort((a, b) => {
    if (Math.abs(a.score - b.score) > 1e-6) return a.score - b.score;
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });

  const picked: LifeProp[] = [];
  for (let i = 0; i < candidates.length && picked.length < maxCount; i++) {
    picked.push(candidates[i].prop);
  }
  return picked;
}

/**
 * S6 落块反馈链确定性控制器：
 * - 统一管理「邻窗轻亮」（最多 4 槽）与「0.5 秒后生活小物破土」（最多 6 槽）；
 * - 快速连点时以有界替换策略防止动画队列无限膨胀；
 * - 零 Three.js 依赖、零 Math.random()，可直接于 node:test 严格单测。
 */
export class PlacementChainController {
  private windowFlashes: WindowFlashEntry[] = [];
  private propSprouts = new Map<string, PropSproutEntry>();

  private triggeredChains = 0;
  private birdStartleChains = 0;
  private windowFlashChains = 0;
  private propSproutChains = 0;
  private peakActiveFlashes = 0;
  private peakActiveSprouts = 0;
  private lastFlashTarget: Vec3 | null = null;
  private lastSproutKind: LifePropKind | null = null;
  private lastSproutKey: string | null = null;
  private lastSproutStartTime: number | null = null;

  public clear(): void {
    this.windowFlashes = [];
    this.propSprouts.clear();
  }

  public prune(now: number): void {
    if (this.windowFlashes.length > 0) {
      this.windowFlashes = this.windowFlashes.filter(
        (entry) => now < entry.startTime + entry.duration,
      );
    }
    if (this.propSprouts.size > 0) {
      for (const [key, entry] of this.propSprouts) {
        if (now > entry.sproutStartTime + entry.duration + 0.1) {
          this.propSprouts.delete(key);
        }
      }
    }
  }

  public recordPlacement(input: PlacementChainInput): PlacementChainOutcome {
    const { now, placedCenter, placedQuadId, skeleton, prevProps, nextProps, startledBirdsCount } =
      input;
    this.prune(now);

    this.triggeredChains++;
    if (startledBirdsCount > 0) {
      this.birdStartleChains++;
    }

    // 1. 邻窗轻亮（+0.14s 起柔和暖亮，重复命中同窗则平滑刷新，上限 4 槽）
    const flashTarget = selectNeighborWindowTarget(skeleton, placedCenter, placedQuadId);
    if (flashTarget) {
      const targetKey = `${Math.round(flashTarget.x * 20)},${Math.round(flashTarget.y * 20)},${Math.round(flashTarget.z * 20)}`;
      const existingIdx = this.windowFlashes.findIndex((f) => f.key === targetKey);
      const entry: WindowFlashEntry = {
        key: targetKey,
        target: flashTarget,
        startTime: now + WINDOW_FLASH_DELAY_SEC,
        duration: WINDOW_FLASH_DURATION_SEC,
      };
      if (existingIdx >= 0) {
        this.windowFlashes[existingIdx] = entry;
      } else {
        if (this.windowFlashes.length >= MAX_ACTIVE_WINDOW_FLASHES) {
          this.windowFlashes.shift();
        }
        this.windowFlashes.push(entry);
      }
      this.windowFlashChains++;
      this.lastFlashTarget = flashTarget;
      if (this.windowFlashes.length > this.peakActiveFlashes) {
        this.peakActiveFlashes = this.windowFlashes.length;
      }
    }

    // 2. 0.50s 后新长出的生活小物萌发（仅对真正新生成的确定性小物，上限 6 槽）
    // 清理已在新骨架中消失的旧待萌发键
    const nextKeySet = new Set<string>();
    for (let i = 0; i < nextProps.length; i++) {
      nextKeySet.add(lifePropKey(nextProps[i]));
    }
    for (const key of this.propSprouts.keys()) {
      if (!nextKeySet.has(key)) {
        this.propSprouts.delete(key);
      }
    }

    const sproutedProps = selectNewlyGrownProps(prevProps, nextProps, placedCenter, 2);
    if (sproutedProps.length > 0) {
      const sproutStart = now + PROP_SPROUT_DELAY_SEC;
      for (const prop of sproutedProps) {
        const key = lifePropKey(prop);
        if (this.propSprouts.has(key)) continue;
        // 超上限时淘汰最早条目（令其立即定型为已完成态，不堆积动画）
        while (this.propSprouts.size >= MAX_ACTIVE_PROP_SPROUTS) {
          const oldestKey = this.propSprouts.keys().next().value;
          if (oldestKey === undefined) break;
          this.propSprouts.delete(oldestKey);
        }
        this.propSprouts.set(key, {
          key,
          kind: prop.kind,
          pos: { ...prop.pos },
          sproutStartTime: sproutStart,
          duration: PROP_SPROUT_DURATION_SEC,
        });
      }
      this.propSproutChains++;
      this.lastSproutKind = sproutedProps[0].kind;
      this.lastSproutKey = lifePropKey(sproutedProps[0]);
      this.lastSproutStartTime = sproutStart;
      if (this.propSprouts.size > this.peakActiveSprouts) {
        this.peakActiveSprouts = this.propSprouts.size;
      }
    }

    return {
      startledBirdsCount,
      windowFlashTarget: flashTarget,
      sproutedProps,
    };
  }

  /** 返回当前仍处于等待或萌发期的小物映射表（key -> sproutStartTime），供几何构建写入 aBirth */
  public getActivePropSproutMap(now: number): ReadonlyMap<string, number> {
    this.prune(now);
    const out = new Map<string, number>();
    for (const [key, entry] of this.propSprouts) {
      out.set(key, entry.sproutStartTime);
    }
    return out;
  }

  /** 采样固定 4 槽 GPU 邻窗暖亮数组（零运行时分配可由调用方直接写入 Vector4） */
  public sampleWindowFlashUniforms(now: number): WindowFlashSample[] {
    this.prune(now);
    const slots: WindowFlashSample[] = [];
    for (let i = 0; i < MAX_ACTIVE_WINDOW_FLASHES; i++) {
      const entry = this.windowFlashes[i];
      if (!entry) {
        slots.push({ x: 0, y: -999, z: 0, intensity: 0 });
      } else {
        const intensity = evaluateWindowFlashIntensity(now - entry.startTime, entry.duration);
        slots.push({
          x: entry.target.x,
          y: entry.target.y,
          z: entry.target.z,
          intensity,
        });
      }
    }
    return slots;
  }

  public getDiagnostics(now: number): PlacementChainDiagnostics {
    this.prune(now);
    return {
      triggeredChains: this.triggeredChains,
      birdStartleChains: this.birdStartleChains,
      windowFlashChains: this.windowFlashChains,
      propSproutChains: this.propSproutChains,
      activeWindowFlashes: this.windowFlashes.length,
      activePropSprouts: this.propSprouts.size,
      peakActiveFlashes: this.peakActiveFlashes,
      peakActiveSprouts: this.peakActiveSprouts,
      lastFlashTarget: this.lastFlashTarget ? { ...this.lastFlashTarget } : null,
      lastSproutKind: this.lastSproutKind,
      lastSproutKey: this.lastSproutKey,
      lastSproutStartTime: this.lastSproutStartTime,
    };
  }
}
