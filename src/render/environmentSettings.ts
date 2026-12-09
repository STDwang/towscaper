export interface BuildEnvironmentSettings {
  timeOfDay: number;
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  lightIntensity: number;
  rainIntensity: number;
  fogIntensity: number;
  windStrength: number;
}

export interface TimeOfDayState {
  label: string;
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  lightIntensity: number;
  nightFactor: number;
  paletteFrom: number;
  paletteTo: number;
  paletteBlend: number;
}

const TIME_OF_DAY_FRAMES = [
  { at: 0, label: '晨', sunAzimuthDeg: 40.6, sunElevationDeg: 24, lightIntensity: 0.86, nightFactor: 0 },
  { at: 0.33, label: '午', sunAzimuthDeg: 90, sunElevationDeg: 66, lightIntensity: 1.05, nightFactor: 0 },
  { at: 0.67, label: '暮', sunAzimuthDeg: 145, sunElevationDeg: 14, lightIntensity: 0.6, nightFactor: 0.55 },
  { at: 1, label: '夜', sunAzimuthDeg: 145, sunElevationDeg: 10, lightIntensity: 0.2, nightFactor: 1 },
] as const;

export const DEFAULT_BUILD_ENVIRONMENT_SETTINGS: BuildEnvironmentSettings = {
  timeOfDay: 0,
  sunAzimuthDeg: 40.6,
  sunElevationDeg: 24,
  lightIntensity: 0.86,
  rainIntensity: 0.28,
  fogIntensity: 0.22,
  windStrength: 0.32,
};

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
  const label = time < 0.17 ? '晨' : time < 0.5 ? '午' : time < 0.84 ? '暮' : '夜';

  return {
    label,
    sunAzimuthDeg: lerp(from.sunAzimuthDeg, to.sunAzimuthDeg),
    sunElevationDeg: lerp(from.sunElevationDeg, to.sunElevationDeg),
    lightIntensity: lerp(from.lightIntensity, to.lightIntensity),
    nightFactor: lerp(from.nightFactor, to.nightFactor),
    paletteFrom: fromIndex,
    paletteTo: fromIndex + 1,
    paletteBlend: blend,
  };
}

export function normalizeBuildEnvironmentSettings(
  settings: BuildEnvironmentSettings,
): BuildEnvironmentSettings {
  return {
    timeOfDay: clamp(settings.timeOfDay ?? DEFAULT_BUILD_ENVIRONMENT_SETTINGS.timeOfDay, 0, 1),
    sunAzimuthDeg: clamp(settings.sunAzimuthDeg, -180, 180),
    sunElevationDeg: clamp(settings.sunElevationDeg, 10, 80),
    lightIntensity: clamp(settings.lightIntensity, 0, 1.5),
    rainIntensity: clamp(settings.rainIntensity, 0, 1),
    fogIntensity: clamp(settings.fogIntensity, 0, 1),
    windStrength: clamp(settings.windStrength ?? DEFAULT_BUILD_ENVIRONMENT_SETTINGS.windStrength, 0, 1),
  };
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}
