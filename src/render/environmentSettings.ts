export interface BuildEnvironmentSettings {
  sunAzimuthDeg: number;
  sunElevationDeg: number;
  lightIntensity: number;
  rainIntensity: number;
  fogIntensity: number;
  windStrength: number;
}

export const DEFAULT_BUILD_ENVIRONMENT_SETTINGS: BuildEnvironmentSettings = {
  sunAzimuthDeg: 40.6,
  sunElevationDeg: 50,
  lightIntensity: 1,
  rainIntensity: 0.28,
  fogIntensity: 0.22,
  windStrength: 0.32,
};

export function normalizeBuildEnvironmentSettings(
  settings: BuildEnvironmentSettings,
): BuildEnvironmentSettings {
  return {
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
