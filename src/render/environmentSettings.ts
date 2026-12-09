export interface BuildEnvironmentSettings {
  timeOfDay: number;
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  lightIntensity: number;
  rainIntensity: number;
  fogIntensity: number;
  windStrength: number;
}

export type TimeOfDayKey = 'dawn' | 'noon' | 'dusk' | 'night';

export interface TimeOfDayPreset {
  key: TimeOfDayKey;
  label: string;
  at: number;
  hint: string;
}

export interface TimeOfDayColors {
  horizon: string;
  zenith: string;
  mist: string;
  cloudLight: string;
  cloudShade: string;
  seaDeep: string;
  waterColor: string;
  waterLight: string;
  waterFar: string;
  waterInk: string;
  waterFoam: string;
  sunColor: string;
  skyFillTop: string;
  skyFillBottom: string;
  shoreWhite: string;
}

export interface TimeOfDayState {
  key: TimeOfDayKey;
  label: string;
  timeOfDay: number;
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  lightIntensity: number;
  nightFactor: number;
  /** 0..1 窗灯总强度（晨/午为 0，暮渐亮，夜全亮） */
  windowGlow: number;
  /** 0..1 檐下灯笼暖光强度（仅暮/夜启用） */
  lanternGlow: number;
  /** 0..1 河灯显隐与暖光强度（暮后期至夜启用） */
  riverLanternGlow: number;
  /** 0..1 炊烟浓淡系数（晨、暮最浓） */
  smokeDensity: number;
  paletteFrom: number;
  paletteTo: number;
  paletteBlend: number;
  colors: TimeOfDayColors;
}

export const SUN_ELEVATION_MIN_DEG = -12;
export const SUN_ELEVATION_MAX_DEG = 80;
export const NIGHT_MOON_ELEVATION_DEG = 24;

export const TIME_OF_DAY_PRESETS: readonly TimeOfDayPreset[] = [
  { key: 'dawn', label: '晨', at: 0, hint: '淡青晨雾，柔和低光，炊烟初起' },
  { key: 'noon', label: '午', at: 0.33, hint: '清透日光，石绿水色，明快清晰' },
  { key: 'dusk', label: '暮', at: 0.67, hint: '灰蓝余晖，窗灯逐盏点亮' },
  { key: 'night', label: '夜', at: 1, hint: '靛青夜色，檐灯河灯暖金晕染' },
] as const;

interface TimeOfDayFrame {
  key: TimeOfDayKey;
  at: number;
  label: string;
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  lightIntensity: number;
  nightFactor: number;
  windowGlow: number;
  lanternGlow: number;
  riverLanternGlow: number;
  smokeDensity: number;
  colors: TimeOfDayColors;
}

/**
 * 四时辰色彩与光影关键帧（对齐 docs/07 附录与 docs/refs/concept/AI_C01..C04）：
 * 晨(0.00) -> 午(0.33) -> 暮(0.67) -> 夜(1.00)
 */
const TIME_OF_DAY_FRAMES: readonly TimeOfDayFrame[] = [
  {
    key: 'dawn',
    at: 0,
    label: '晨',
    sunAzimuthDeg: 40.6,
    sunElevationDeg: 26,
    lightIntensity: 0.96,
    nightFactor: 0,
    windowGlow: 0,
    lanternGlow: 0,
    riverLanternGlow: 0,
    smokeDensity: 1.0,
    colors: {
      horizon: '#D8D7C4',
      zenith: '#9FBCBF',
      mist: '#D4DDD5',
      cloudLight: '#F3EFE4',
      cloudShade: '#9AA8A5',
      seaDeep: '#5C8887',
      waterColor: '#699793',
      waterLight: '#97BDB3',
      waterFar: '#B7C8BF',
      waterInk: '#253134',
      waterFoam: '#EDE9DD',
      sunColor: '#FFF1D6',
      skyFillTop: '#B4C8CE',
      skyFillBottom: '#7890A0',
      shoreWhite: '#ECE7D8',
    },
  },
  {
    key: 'noon',
    at: 0.33,
    label: '午',
    sunAzimuthDeg: 86,
    sunElevationDeg: 64,
    lightIntensity: 1.15,
    nightFactor: 0,
    windowGlow: 0,
    lanternGlow: 0,
    riverLanternGlow: 0,
    smokeDensity: 0.45,
    colors: {
      horizon: '#ECE0C4',
      zenith: '#A6C9CC',
      mist: '#EFE7D4',
      cloudLight: '#FFFBF2',
      cloudShade: '#AAB3AC',
      seaDeep: '#5D8F87',
      waterColor: '#74A89B',
      waterLight: '#AAD2B5',
      waterFar: '#CCD7C4',
      waterInk: '#242D2E',
      waterFoam: '#F6F3E8',
      sunColor: '#FFF8E6',
      skyFillTop: '#CAE0DC',
      skyFillBottom: '#86A09E',
      shoreWhite: '#F4EFE0',
    },
  },
  {
    key: 'dusk',
    at: 0.67,
    label: '暮',
    sunAzimuthDeg: 148,
    sunElevationDeg: 16,
    lightIntensity: 0.88,
    nightFactor: 0.5,
    windowGlow: 0.78,
    lanternGlow: 0.85,
    riverLanternGlow: 0.38,
    smokeDensity: 0.95,
    colors: {
      horizon: '#D6A888',
      zenith: '#6B788E',
      mist: '#C2A48C',
      cloudLight: '#F2CBA0',
      cloudShade: '#7A7C8C',
      seaDeep: '#476E73',
      waterColor: '#5C8384',
      waterLight: '#89A398',
      waterFar: '#B4A28E',
      waterInk: '#222F36',
      waterFoam: '#D6CAB4',
      sunColor: '#FFAC60',
      skyFillTop: '#8C8E9E',
      skyFillBottom: '#56647D',
      shoreWhite: '#D8CEBA',
    },
  },
  {
    key: 'night',
    at: 1,
    label: '夜',
    sunAzimuthDeg: 148,
    sunElevationDeg: -10,
    lightIntensity: 0.5,
    nightFactor: 1,
    windowGlow: 1,
    lanternGlow: 1,
    riverLanternGlow: 1,
    smokeDensity: 0.22,
    colors: {
      horizon: '#4E6D82',
      zenith: '#324E64',
      mist: '#466478',
      cloudLight: '#688598',
      cloudShade: '#3B5468',
      seaDeep: '#365B6C',
      waterColor: '#3E6C7C',
      waterLight: '#548694',
      waterFar: '#3D6274',
      waterInk: '#1D3542',
      waterFoam: '#7AA0AC',
      sunColor: '#A4CAE4',
      skyFillTop: '#6E92AE',
      skyFillBottom: '#3E5A74',
      shoreWhite: '#86AAB6',
    },
  },
] as const;

export const DEFAULT_BUILD_ENVIRONMENT_SETTINGS: BuildEnvironmentSettings = {
  timeOfDay: 0,
  sunAzimuthDeg: 40.6,
  sunElevationDeg: 26,
  lightIntensity: 0.96,
  rainIntensity: 0.28,
  fogIntensity: 0.22,
  windStrength: 0.28,
};

function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.startsWith('#') ? hex.slice(1) : hex;
  const num = Number.parseInt(clean, 16);
  return [(num >> 16) & 0xff, (num >> 8) & 0xff, num & 0xff];
}

function toHexChannel(value: number): string {
  return Math.round(Math.min(255, Math.max(0, value)))
    .toString(16)
    .padStart(2, '0');
}

export function lerpHexColor(fromHex: string, toHex: string, t: number): string {
  const clamped = clamp(t, 0, 1);
  const [r0, g0, b0] = parseHexRgb(fromHex);
  const [r1, g1, b1] = parseHexRgb(toHex);
  const r = r0 + (r1 - r0) * clamped;
  const g = g0 + (g1 - g0) * clamped;
  const b = b0 + (b1 - b0) * clamped;
  return `#${toHexChannel(r)}${toHexChannel(g)}${toHexChannel(b)}`;
}

export function getTimeOfDayState(timeOfDay: number): TimeOfDayState {
  const time = clamp(timeOfDay, 0, 1);
  let fromIndex = TIME_OF_DAY_FRAMES.length - 2;
  for (let i = 0; i < TIME_OF_DAY_FRAMES.length - 1; i++) {
    if (time <= TIME_OF_DAY_FRAMES[i + 1].at) {
      fromIndex = i;
      break;
    }
  }

  const from = TIME_OF_DAY_FRAMES[fromIndex];
  const to = TIME_OF_DAY_FRAMES[fromIndex + 1];
  const linearBlend = (time - from.at) / (to.at - from.at);
  const blend = linearBlend * linearBlend * (3 - 2 * linearBlend);
  const lerp = (a: number, b: number) => a + (b - a) * blend;
  const key: TimeOfDayKey = time < 0.17 ? 'dawn' : time < 0.5 ? 'noon' : time < 0.84 ? 'dusk' : 'night';
  const label = key === 'dawn' ? '晨' : key === 'noon' ? '午' : key === 'dusk' ? '暮' : '夜';

  const fc = from.colors;
  const tc = to.colors;
  const colors: TimeOfDayColors = {
    horizon: lerpHexColor(fc.horizon, tc.horizon, blend),
    zenith: lerpHexColor(fc.zenith, tc.zenith, blend),
    mist: lerpHexColor(fc.mist, tc.mist, blend),
    cloudLight: lerpHexColor(fc.cloudLight, tc.cloudLight, blend),
    cloudShade: lerpHexColor(fc.cloudShade, tc.cloudShade, blend),
    seaDeep: lerpHexColor(fc.seaDeep, tc.seaDeep, blend),
    waterColor: lerpHexColor(fc.waterColor, tc.waterColor, blend),
    waterLight: lerpHexColor(fc.waterLight, tc.waterLight, blend),
    waterFar: lerpHexColor(fc.waterFar, tc.waterFar, blend),
    waterInk: lerpHexColor(fc.waterInk, tc.waterInk, blend),
    waterFoam: lerpHexColor(fc.waterFoam, tc.waterFoam, blend),
    sunColor: lerpHexColor(fc.sunColor, tc.sunColor, blend),
    skyFillTop: lerpHexColor(fc.skyFillTop, tc.skyFillTop, blend),
    skyFillBottom: lerpHexColor(fc.skyFillBottom, tc.skyFillBottom, blend),
    shoreWhite: lerpHexColor(fc.shoreWhite, tc.shoreWhite, blend),
  };

  return {
    key,
    label,
    timeOfDay: time,
    sunAzimuthDeg: lerp(from.sunAzimuthDeg, to.sunAzimuthDeg),
    sunElevationDeg: lerp(from.sunElevationDeg, to.sunElevationDeg),
    lightIntensity: lerp(from.lightIntensity, to.lightIntensity),
    nightFactor: lerp(from.nightFactor, to.nightFactor),
    windowGlow: lerp(from.windowGlow, to.windowGlow),
    lanternGlow: lerp(from.lanternGlow, to.lanternGlow),
    riverLanternGlow: lerp(from.riverLanternGlow, to.riverLanternGlow),
    smokeDensity: lerp(from.smokeDensity, to.smokeDensity),
    paletteFrom: fromIndex,
    paletteTo: fromIndex + 1,
    paletteBlend: blend,
    colors,
  };
}

/**
 * 按时辰驱动默认太阳方位/高度/光强，保留玩家当前雨、雾、风设定。
 */
export function applyTimeOfDayDefaults(
  current: BuildEnvironmentSettings,
  timeOfDay: number,
): BuildEnvironmentSettings {
  const state = getTimeOfDayState(timeOfDay);
  return normalizeBuildEnvironmentSettings({
    ...current,
    timeOfDay: state.timeOfDay,
    sunAzimuthDeg: state.sunAzimuthDeg,
    sunElevationDeg: state.sunElevationDeg,
    lightIntensity: state.lightIntensity,
  });
}

export interface WeatherImageryState {
  /** 0..1 斜风细雨强度 */
  rainStreakIntensity: number;
  /** 0..1 檐下滴水强度（雨中及浓雾/雨后仍轻滴） */
  eaveDripIntensity: number;
  /** 0..1 雨后石板与瓦面发湿程度（按 C1 矿物水墨晕染，无写实高光） */
  surfaceWetness: number;
  /** 0..1 落梅花瓣飘落密度 */
  plumPetalDensity: number;
  /** 0..1 柳絮飘飞密度（晴/薄雾微风最盛，骤雨自动收敛） */
  willowCatkinDensity: number;
  /** 0..1 水面雨点同心涟漪强度 */
  waterRippleStrength: number;
}

/**
 * S4 天气意象统一状态求解（纯函数、完全确定性）：
 * 与现有雨量 / 雾度 / 风力 / 时辰滑杆完全统一，不维护第二套平行状态。
 */
export function computeWeatherImageryState(settings: BuildEnvironmentSettings): WeatherImageryState {
  const norm = normalizeBuildEnvironmentSettings(settings);
  const rain = norm.rainIntensity;
  const fog = norm.fogIntensity;
  const wind = norm.windStrength;
  const nightFactor = getTimeOfDayState(norm.timeOfDay).nightFactor;

  const eaveDripIntensity =
    rain > 0.02
      ? clamp(0.16 + rain * 0.95, 0, 1)
      : fog > 0.55
        ? clamp((fog - 0.55) * 0.65, 0, 0.32)
        : 0;

  // C1 雨后青石板润湿感：轻雨即显润泽（~0.54），骤雨深润（~0.98），晴岚干爽（~0.03）
  const surfaceWetness = clamp((rain > 0 ? Math.pow(rain, 0.65) * 0.96 : 0) + fog * 0.22, 0, 1);

  // 落梅：微风与轻雨皆可飘落，骤雨时略收敛以防画面杂乱
  const plumPetalDensity = clamp((0.46 + wind * 0.54) * (1 - rain * 0.52), 0.16, 1);

  // 柳絮：晴朗与薄雾微风最轻盈，中大雨时雨水打落自动归零，夜晚减淡
  const rainSuppression = clamp(1 - rain / 0.42, 0, 1);
  const willowCatkinDensity = clamp(
    rainSuppression * (0.48 + wind * 0.52) * (1 - nightFactor * 0.55),
    0,
    1,
  );

  const waterRippleStrength = rain > 0.01 ? clamp(0.24 + rain * 0.76, 0, 1) : 0;

  return {
    rainStreakIntensity: rain,
    eaveDripIntensity,
    surfaceWetness,
    plumPetalDensity,
    willowCatkinDensity,
    waterRippleStrength,
  };
}

/**
 * 将太阳高度角（-12°..80°）连续映射到时辰（0.33 午 -> 0.67 暮 -> 1.00 夜）：
 * - >= 64°：正午清透日光（0.33）
 * - 64° -> 16°：午后渐入黄昏（0.33 -> 0.67）
 * - 16° -> -4°：日落西沉至入夜（0.67 -> 1.00），窗灯与檐灯渐次亮起
 * - <= -4°：沉夜满星（1.00），确保拖至 Y 轴最底端即完全入夜
 */
export function timeOfDayFromSunElevation(sunElevationDeg: number): number {
  const elev = clamp(sunElevationDeg, SUN_ELEVATION_MIN_DEG, SUN_ELEVATION_MAX_DEG);
  if (elev >= 64) return 0.33;
  if (elev >= 16) {
    const t = (64 - elev) / (64 - 16);
    return 0.33 + t * (0.67 - 0.33);
  }
  if (elev > -4) {
    const t = (16 - elev) / (16 - -4);
    return 0.67 + t * (1 - 0.67);
  }
  return 1;
}

/**
 * 求解实际方向光（日光/月光）的渲染仰角：
 * 日落入夜后太阳位于地平线下（sunElevationDeg <= 0），方向光平滑切换为高位清冷月光（24°），
 * 保持水平方位角可控且避免阴影与水面高光从地底反向照射。
 */
export function getEffectiveLightElevationDeg(sunElevationDeg: number, nightFactor: number): number {
  const clampedSun = Math.max(8, clamp(sunElevationDeg, SUN_ELEVATION_MIN_DEG, SUN_ELEVATION_MAX_DEG));
  const moonBlend = clamp((nightFactor - 0.5) / 0.5, 0, 1);
  const smoothMoon = moonBlend * moonBlend * (3 - 2 * moonBlend);
  return clampedSun + (NIGHT_MOON_ELEVATION_DEG - clampedSun) * smoothMoon;
}

/**
 * 统一处理环境参数更新：
 * - 显式更新时辰时，联动默认日光方位、高度与光强；
 * - 拖动日光方向控制板改变太阳高度角时，同步联动昼夜时辰、天水全局环境光与窗灯开关。
 */
export function applyEnvironmentUpdate(
  current: BuildEnvironmentSettings,
  update: Partial<BuildEnvironmentSettings>,
): BuildEnvironmentSettings {
  if (update.timeOfDay !== undefined) {
    const base = applyTimeOfDayDefaults(current, update.timeOfDay);
    return normalizeBuildEnvironmentSettings({ ...base, ...update });
  }
  if (update.sunElevationDeg !== undefined) {
    const nextElevation = clamp(update.sunElevationDeg, SUN_ELEVATION_MIN_DEG, SUN_ELEVATION_MAX_DEG);
    const elevationChanged = Math.abs(nextElevation - current.sunElevationDeg) >= 0.01;
    if (elevationChanged) {
      const nextTimeOfDay = timeOfDayFromSunElevation(nextElevation);
      const nextState = getTimeOfDayState(nextTimeOfDay);
      return normalizeBuildEnvironmentSettings({
        ...current,
        ...update,
        timeOfDay: nextTimeOfDay,
        sunElevationDeg: nextElevation,
        lightIntensity: update.lightIntensity ?? nextState.lightIntensity,
      });
    }
  }
  return normalizeBuildEnvironmentSettings({ ...current, ...update });
}

export function normalizeBuildEnvironmentSettings(
  settings: BuildEnvironmentSettings,
): BuildEnvironmentSettings {
  return {
    timeOfDay: clamp(settings.timeOfDay ?? DEFAULT_BUILD_ENVIRONMENT_SETTINGS.timeOfDay, 0, 1),
    sunAzimuthDeg: clamp(settings.sunAzimuthDeg, -180, 180),
    sunElevationDeg: clamp(settings.sunElevationDeg, SUN_ELEVATION_MIN_DEG, SUN_ELEVATION_MAX_DEG),
    lightIntensity: clamp(settings.lightIntensity, 0, 1.5),
    rainIntensity: clamp(settings.rainIntensity, 0, 1),
    fogIntensity: clamp(settings.fogIntensity, 0, 1),
    windStrength: clamp(settings.windStrength ?? DEFAULT_BUILD_ENVIRONMENT_SETTINGS.windStrength, 0, 1),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}
