/**
 * S5 纯逻辑声景与空间音频规划器（严禁依赖 DOM / Web Audio / three）：
 * 1. 五声木鱼 + 古琴泛音音阶（覆盖 y = 0..6 全部 7 层），落块与拆块共用同套音阶；
 * 2. 相机相对 3D 空间化投影（左右声像 pan、距离衰减 gain、空气低通截止频率 lowpassHz）；
 * 3. 四时辰（晨 / 午 / 暮 / 夜）低密度防疲劳稀疏环境事件调度（晨鸡、早雀、午间巷陌梆声、暮色橹声、归鸟、夜虫、檐滴）。
 */

import type { RandomSource } from '../render/random';
import { getTimeOfDayState, type TimeOfDayKey } from '../render/environmentSettings';

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

/**
 * 7 层江南五声音阶（宫 C5, 商 D5, 角 E5, 徵 G5, 羽 A5, 高宫 C6, 高商 D6）
 * 严格覆盖 v2 建筑全部 7 层（y = 0 台基 .. y = 6 顶层）。
 */
export const PENTATONIC_7_HZ: readonly number[] = [
  523.25, // y=0 C5 宫
  587.33, // y=1 D5 商
  659.25, // y=2 E5 角
  783.99, // y=3 G5 徵
  880.0,  // y=4 A5 羽
  1046.5, // y=5 C6 高宫
  1174.66, // y=6 D6 高商
];

export interface ScaleNoteResult {
  noteIndex: number;
  /** 古琴泛音频率（Hz） */
  harmonicHz: number;
  /** 木鱼腔体基频（Hz） */
  woodblockHz: number;
}

/**
 * 计算落块或拆块的五声音阶音高（纯函数，无 Math.random）。
 * - 高度 y (0..6) 严格驱动音高递增；
 * - 连续快速操作（< 0.42s）落到同音时在相邻五声音轻步游走，避免机械重复；
 * - 拆块较落块低一个四度/五度柔落，仍严守同套五声音阶。
 */
export function computeScaleNote(
  y: number,
  action: 'place' | 'demolish',
  lastNoteIndex: number,
  sinceLastSec: number,
  rand: RandomSource,
): ScaleNoteResult {
  const maxIdx = PENTATONIC_7_HZ.length - 1;
  const clampedY = Number.isFinite(y) ? Math.max(0, Math.min(maxIdx, Math.floor(y))) : 0;
  let idx = clampedY;

  if (sinceLastSec >= 0 && sinceLastSec < 0.42 && idx === lastNoteIndex) {
    const step = rand() < 0.5 ? -1 : 1;
    idx = Math.max(0, Math.min(maxIdx, idx + step));
    if (idx === lastNoteIndex) {
      idx = Math.max(0, Math.min(maxIdx, idx - step));
    }
  }

  const baseHz = PENTATONIC_7_HZ[idx];
  if (action === 'place') {
    return {
      noteIndex: idx,
      harmonicHz: baseHz,
      // 木鱼基频落在低八度偏温润木腔区（约 260..587 Hz）
      woodblockHz: baseHz * 0.5,
    };
  }

  // 拆块：同套五声音阶低八度轻落（柔和收束，按高度分明）
  return {
    noteIndex: idx,
    harmonicHz: baseHz * 0.5,
    woodblockHz: baseHz * 0.375,
  };
}

export interface SpatialAudioParams {
  /** 立体声声像 [-0.85, +0.85] */
  pan: number;
  /** 距离衰减增益 [0.06, 1.0] */
  gain: number;
  /** 空气吸收低通截止频率（Hz，近处清亮、远处温润） */
  lowpassHz: number;
  /** 声源到相机的世界距离 */
  distance: number;
}

export interface CameraBasis {
  position: Vec3Like;
  right: Vec3Like;
  forward: Vec3Like;
}

/**
 * 将世界坐标声源投影为相对相机的立体声声像、距离音量和空气吸收低通频率。
 */
export function computeSpatialAudioParams(
  source: Vec3Like,
  camera: CameraBasis,
  refDistance = 12,
  maxDistance = 42,
): SpatialAudioParams {
  const dx = source.x - camera.position.x;
  const dy = source.y - camera.position.y;
  const dz = source.z - camera.position.z;
  const dist = Math.hypot(dx, dy, dz);

  if (dist < 1e-4) {
    return { pan: 0, gain: 1, lowpassHz: 6800, distance: 0 };
  }

  const invD = 1 / dist;
  const nx = dx * invD;
  const ny = dy * invD;
  const nz = dz * invD;

  const rightDot = nx * camera.right.x + ny * camera.right.y + nz * camera.right.z;
  const pan = clamp(rightDot * 0.88, -0.85, 0.85);

  // 平滑反比衰减：refDistance 内饱满，拉远至 maxDistance 时自然柔退至远景
  const normDist = Math.max(0, dist - refDistance * 0.55) / Math.max(1, maxDistance - refDistance * 0.55);
  const gain = clamp(1 / (1 + normDist * normDist * 2.4), 0.08, 1);

  // 远处高频自然衰减（空气吸收），避免远景尖锐
  const farRatio = clamp(dist / Math.max(1, maxDistance), 0, 1);
  const lowpassHz = Math.round(6800 - farRatio * 4600);

  return { pan, gain, lowpassHz, distance: dist };
}

export type AmbientEventKind =
  | 'rooster'
  | 'morning_bird'
  | 'street_vendor'
  | 'oar_splash'
  | 'returning_bird'
  | 'night_cricket'
  | 'eave_drip';

export interface SoundscapeAnchors {
  islandCenter: Vec3Like;
  blockCount: number;
  boats: readonly Vec3Like[];
  birds: readonly Vec3Like[];
  eaves: readonly Vec3Like[];
  streets: readonly Vec3Like[];
  trees: readonly Vec3Like[];
}

export interface AmbientEventWeights {
  timeKey: TimeOfDayKey;
  /** 本时段建议事件最小/最大间隔（秒），保证留白不累耳 */
  minIntervalSec: number;
  maxIntervalSec: number;
  weights: Record<AmbientEventKind, number>;
}

/**
 * 依据时辰、雨量、风力与岛屿真实元素计算各环境事件的权重（纯函数）。
 * 严格约束：
 * - 空岛（blockCount === 0）不触发村舍鸡鸣、街巷梆声或檐滴；
 * - 骤雨压低晨鸡、街巷声与夜虫，突出檐滴与雨幕；
 * - 留白充裕（间隔 5.5–13.0 秒），绝无高密度持续循环。
 */
export function computeAmbientEventWeights(
  timeOfDay: number,
  rainIntensity: number,
  fogIntensity: number,
  windStrength: number,
  anchors: SoundscapeAnchors,
): AmbientEventWeights {
  const tod = getTimeOfDayState(timeOfDay);
  const rain = clamp(rainIntensity, 0, 1);
  const fog = clamp(fogIntensity, 0, 1);
  const wind = clamp(windStrength, 0, 1);

  const hasVillage = anchors.blockCount >= 4;
  const hasBoats = anchors.boats.length > 0;
  const hasBirds = anchors.birds.length > 0;
  const hasEaves = anchors.eaves.length > 0;
  const hasStreets = anchors.streets.length > 0 || anchors.blockCount >= 8;
  const hasTrees = anchors.trees.length > 0 || hasVillage;

  const dryFactor = clamp(1 - rain * 1.35, 0, 1);
  const mildRainFactor = clamp(1 - Math.max(0, rain - 0.55) * 2.2, 0, 1);
  const dripFactor = rain > 0.04 ? clamp(0.35 + rain * 0.9, 0, 1) : fog > 0.6 ? 0.25 : 0;

  const weights: Record<AmbientEventKind, number> = {
    rooster: 0,
    morning_bird: 0,
    street_vendor: 0,
    oar_splash: 0,
    returning_bird: 0,
    night_cricket: 0,
    eave_drip: 0,
  };

  if (tod.key === 'dawn') {
    weights.rooster = hasVillage ? 0.22 * dryFactor : 0;
    weights.morning_bird = hasBirds ? 0.52 * mildRainFactor : 0;
    weights.oar_splash = hasBoats ? 0.34 : 0;
    weights.eave_drip = hasEaves ? 0.45 * dripFactor : 0;
  } else if (tod.key === 'noon') {
    weights.street_vendor = hasStreets ? 0.38 * dryFactor : 0;
    weights.morning_bird = hasBirds ? 0.28 * mildRainFactor : 0;
    weights.oar_splash = hasBoats ? 0.36 : 0;
    weights.eave_drip = hasEaves ? 0.48 * dripFactor : 0;
  } else if (tod.key === 'dusk') {
    weights.oar_splash = hasBoats ? 0.52 : 0;
    weights.returning_bird = hasBirds ? 0.38 * mildRainFactor : 0;
    weights.street_vendor = hasStreets ? 0.14 * dryFactor : 0;
    weights.eave_drip = hasEaves ? 0.48 * dripFactor : 0;
  } else {
    // night
    weights.night_cricket = hasTrees ? 0.58 * dryFactor * (1 - wind * 0.35) : 0;
    weights.oar_splash = hasBoats ? 0.16 : 0;
    weights.eave_drip = hasEaves ? 0.62 * dripFactor : 0;
  }

  // 防疲劳稀疏节拍：夜晚更静谧，雨中略活跃但仍保持 >= 5.2s 留白
  const baseMin = tod.key === 'night' ? 6.8 : 5.6;
  const baseMax = tod.key === 'night' ? 13.5 : 11.4;
  const rainTrim = dripFactor * 0.8;

  return {
    timeKey: tod.key,
    minIntervalSec: Math.max(5.0, baseMin - rainTrim),
    maxIntervalSec: Math.max(8.5, baseMax - rainTrim * 1.2),
    weights,
  };
}

export interface ScheduledAmbientEvent {
  kind: AmbientEventKind;
  position: Vec3Like;
  spatial: SpatialAudioParams;
}

const EVENT_ORDER: readonly AmbientEventKind[] = [
  'rooster',
  'morning_bird',
  'street_vendor',
  'oar_splash',
  'returning_bird',
  'night_cricket',
  'eave_drip',
];

function pickAnchor(list: readonly Vec3Like[], fallback: Vec3Like, rand: RandomSource): Vec3Like {
  if (list.length === 0) return fallback;
  const idx = Math.floor(rand() * list.length) % list.length;
  return list[idx];
}

/**
 * 按权重、防连续同音约束及真实场景挂点选出下一个空间化环境声事件。
 */
export function selectAmbientEvent(
  profile: AmbientEventWeights,
  anchors: SoundscapeAnchors,
  camera: CameraBasis,
  lastKind: AmbientEventKind | null,
  rand: RandomSource,
): ScheduledAmbientEvent | null {
  let total = 0;
  const adjusted: number[] = [];

  for (let i = 0; i < EVENT_ORDER.length; i++) {
    const kind = EVENT_ORDER[i];
    let w = profile.weights[kind];
    // 晨鸡和叫卖绝不连续重复，其余事件连续重复降权 65% 以免听觉疲劳
    if (kind === lastKind) {
      w *= kind === 'rooster' || kind === 'street_vendor' ? 0.0 : 0.35;
    }
    adjusted.push(w);
    total += w;
  }

  if (total <= 1e-4) {
    // 若仅剩单一可用事件且刚被降权，则允许按原权重放行（除晨鸡外）
    for (let i = 0; i < EVENT_ORDER.length; i++) {
      const kind = EVENT_ORDER[i];
      const w = kind === 'rooster' && kind === lastKind ? 0 : profile.weights[kind];
      adjusted[i] = w;
      total += w;
    }
    if (total <= 1e-4) return null;
  }

  let cursor = rand() * total;
  let chosen: AmbientEventKind = EVENT_ORDER[0];
  for (let i = 0; i < EVENT_ORDER.length; i++) {
    cursor -= adjusted[i];
    if (cursor <= 0) {
      chosen = EVENT_ORDER[i];
      break;
    }
  }

  let position: Vec3Like = anchors.islandCenter;
  switch (chosen) {
    case 'rooster': {
      // 远村晨鸡：偏离岛心外缘，带有清远空间感
      const angle = rand() * Math.PI * 2;
      position = {
        x: anchors.islandCenter.x + Math.cos(angle) * 7.5,
        y: 1.4,
        z: anchors.islandCenter.z + Math.sin(angle) * 7.5,
      };
      break;
    }
    case 'morning_bird':
    case 'returning_bird':
      position = pickAnchor(anchors.birds, anchors.islandCenter, rand);
      break;
    case 'oar_splash':
      position = pickAnchor(anchors.boats, anchors.islandCenter, rand);
      break;
    case 'street_vendor':
      position = pickAnchor(anchors.streets, anchors.islandCenter, rand);
      break;
    case 'night_cricket':
      position = pickAnchor(anchors.trees, anchors.islandCenter, rand);
      break;
    case 'eave_drip':
      position = pickAnchor(anchors.eaves, anchors.islandCenter, rand);
      break;
  }

  const spatial = computeSpatialAudioParams(position, camera);
  return { kind: chosen, position, spatial };
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(v) ? v : min));
}
