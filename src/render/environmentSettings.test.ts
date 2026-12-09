import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
  NIGHT_MOON_ELEVATION_DEG,
  SUN_ELEVATION_MAX_DEG,
  SUN_ELEVATION_MIN_DEG,
  TIME_OF_DAY_PRESETS,
  applyEnvironmentUpdate,
  applyTimeOfDayDefaults,
  computeWeatherImageryState,
  getEffectiveLightElevationDeg,
  getTimeOfDayState,
  lerpHexColor,
  normalizeBuildEnvironmentSettings,
  timeOfDayFromSunElevation,
} from './environmentSettings';

test('time-of-day state covers dawn, noon, dusk, and night stops cleanly', () => {
  assert.equal(TIME_OF_DAY_PRESETS.length, 4);
  const dawn = getTimeOfDayState(0);
  const noon = getTimeOfDayState(0.33);
  const dusk = getTimeOfDayState(0.67);
  const night = getTimeOfDayState(1);

  assert.equal(dawn.key, 'dawn');
  assert.equal(dawn.label, '晨');
  assert.equal(noon.key, 'noon');
  assert.equal(noon.label, '午');
  assert.equal(dusk.key, 'dusk');
  assert.equal(dusk.label, '暮');
  assert.equal(night.key, 'night');
  assert.equal(night.label, '夜');
  assert.equal(night.nightFactor, 1);

  // Palette anchors match calibrated four-period tokens (dawn -> noon -> dusk -> deep night)
  assert.equal(dawn.colors.waterColor.toLowerCase(), '#699793');
  assert.equal(noon.colors.waterColor.toLowerCase(), '#74a89b');
  assert.equal(dusk.colors.waterColor.toLowerCase(), '#5c8384');
  assert.equal(night.colors.waterColor.toLowerCase(), '#3e6c7c');
});

test('time-of-day lighting and glow curves are deterministic and monotonic into dusk/night', () => {
  const sampleA = getTimeOfDayState(0.67);
  const sampleB = getTimeOfDayState(0.67);
  assert.deepEqual(sampleA, sampleB);

  const dawn = getTimeOfDayState(0);
  const noon = getTimeOfDayState(0.33);
  const dusk = getTimeOfDayState(0.67);
  const night = getTimeOfDayState(1);

  // Noon has highest solar elevation and intensity; night has lowest intensity
  assert.ok(noon.sunElevationDeg > dawn.sunElevationDeg);
  assert.ok(noon.sunElevationDeg > dusk.sunElevationDeg);
  assert.ok(noon.lightIntensity > dusk.lightIntensity);
  assert.ok(dusk.lightIntensity > night.lightIntensity);

  // C1 window/lantern/river-lantern glow stays 0 in dawn/noon and rises through dusk -> night
  assert.equal(dawn.windowGlow, 0);
  assert.equal(noon.windowGlow, 0);
  assert.ok(dusk.windowGlow > 0.3 && dusk.windowGlow < night.windowGlow);
  assert.equal(night.windowGlow, 1);
  assert.equal(dawn.riverLanternGlow, 0);
  assert.equal(noon.riverLanternGlow, 0);
  assert.ok(dusk.riverLanternGlow > 0.25 && night.riverLanternGlow === 1);

  // Chimney smoke peaks at dawn & dusk (hearth rhythm), lighter at noon & deep night
  assert.ok(dawn.smokeDensity > noon.smokeDensity);
  assert.ok(dusk.smokeDensity > noon.smokeDensity);
  assert.ok(dusk.smokeDensity > night.smokeDensity);
});

test('time-of-day interpolates smoothly, clamps invalid values, and preserves weather on applyTimeOfDayDefaults', () => {
  const morning = getTimeOfDayState(0.2);
  const noon = getTimeOfDayState(0.33);
  assert.ok(morning.sunElevationDeg > 24 && morning.sunElevationDeg < noon.sunElevationDeg);
  assert.equal(lerpHexColor('#000000', '#FFFFFF', 0.5).toLowerCase(), '#808080');
  assert.equal(lerpHexColor('#112233', '#AABBCC', 0).toLowerCase(), '#112233');
  assert.equal(lerpHexColor('#112233', '#AABBCC', 1).toLowerCase(), '#aabbcc');

  assert.equal(getTimeOfDayState(-1).label, '晨');
  assert.equal(getTimeOfDayState(Number.NaN).label, '晨');
  assert.equal(getTimeOfDayState(Number.POSITIVE_INFINITY).label, '晨');
  assert.equal(getTimeOfDayState(99).label, '夜');
  assert.equal(
    normalizeBuildEnvironmentSettings({
      ...DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
      timeOfDay: 2,
    }).timeOfDay,
    1,
  );

  const rainyDawn = {
    ...DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
    rainIntensity: 0.92,
    fogIntensity: 0.3,
    windStrength: 0.82,
  };
  const rainyDusk = applyTimeOfDayDefaults(rainyDawn, 0.67);
  assert.equal(rainyDusk.timeOfDay, 0.67);
  assert.equal(rainyDusk.rainIntensity, 0.92);
  assert.equal(rainyDusk.fogIntensity, 0.3);
  assert.equal(rainyDusk.windStrength, 0.82);
  assert.equal(rainyDusk.sunElevationDeg, getTimeOfDayState(0.67).sunElevationDeg);
});

test('[S4] computeWeatherImageryState derives deterministic drizzle, eaves drips, petals, catkins, wetness, and ripples across all 4 presets', () => {
  const clear = computeWeatherImageryState({
    ...DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
    rainIntensity: 0,
    fogIntensity: 0.12,
    windStrength: 0.14,
  });
  const drizzle = computeWeatherImageryState({
    ...DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
    rainIntensity: 0.32,
    fogIntensity: 0.36,
    windStrength: 0.34,
  });
  const storm = computeWeatherImageryState({
    ...DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
    rainIntensity: 0.92,
    fogIntensity: 0.3,
    windStrength: 0.82,
  });
  const mist = computeWeatherImageryState({
    ...DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
    rainIntensity: 0.02,
    fogIntensity: 0.86,
    windStrength: 0.08,
  });

  // Deterministic
  assert.deepEqual(
    drizzle,
    computeWeatherImageryState({
      ...DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
      rainIntensity: 0.32,
      fogIntensity: 0.36,
      windStrength: 0.34,
    }),
  );

  // Clear day: zero rain/ripples/drips, dry flagstones, gentle floating plum petals & willow catkins
  assert.equal(clear.rainStreakIntensity, 0);
  assert.equal(clear.eaveDripIntensity, 0);
  assert.equal(clear.waterRippleStrength, 0);
  assert.ok(clear.surfaceWetness <= 0.05, `clear day wetness should stay dry, got ${clear.surfaceWetness}`);
  assert.ok(clear.plumPetalDensity >= 0.4, `clear day should drift plum petals, got ${clear.plumPetalDensity}`);
  assert.ok(clear.willowCatkinDensity >= 0.35, `clear day should drift willow catkins, got ${clear.willowCatkinDensity}`);

  // Drizzle vs Storm monotonicity: rain, drips, wetness, ripples all rise monotonically
  assert.ok(drizzle.eaveDripIntensity > 0.3 && storm.eaveDripIntensity > drizzle.eaveDripIntensity);
  assert.ok(drizzle.surfaceWetness > 0.5 && storm.surfaceWetness > drizzle.surfaceWetness);
  assert.ok(drizzle.waterRippleStrength > 0.35 && storm.waterRippleStrength > drizzle.waterRippleStrength);

  // Heavy rain suppresses willow catkins (soaked down) while wind-blown drizzle/storm still sheds plum petals
  assert.equal(storm.willowCatkinDensity, 0);
  assert.ok(drizzle.plumPetalDensity > 0.3);

  // Morning mist: gentle dew dampness on flagstones and eaves dew drops, soft catkins & petals
  assert.ok(mist.surfaceWetness > clear.surfaceWetness && mist.surfaceWetness < drizzle.surfaceWetness);
  assert.ok(mist.eaveDripIntensity > 0.1);
  assert.ok(mist.willowCatkinDensity > 0.2);
});

test('lowering sun elevation to the bottom of the Y axis transitions to full night with lit windows and safe moonlight elevation', () => {
  const dusk = getTimeOfDayState(0.67);
  const night = getTimeOfDayState(1);
  assert.ok(night.sunElevationDeg < 0 && night.sunElevationDeg < dusk.sunElevationDeg);

  // Elevation curve maps high sun -> noon, low sun -> dusk, bottom of Y axis -> full night
  assert.equal(timeOfDayFromSunElevation(SUN_ELEVATION_MAX_DEG), 0.33);
  assert.equal(timeOfDayFromSunElevation(16), 0.67);
  assert.equal(timeOfDayFromSunElevation(-4), 1);
  assert.equal(timeOfDayFromSunElevation(SUN_ELEVATION_MIN_DEG), 1);

  // Dragging sun pad down from default daytime to bottom of Y axis turns scene into night & lights windows
  const draggedToBottom = applyEnvironmentUpdate(DEFAULT_BUILD_ENVIRONMENT_SETTINGS, {
    sunAzimuthDeg: 25,
    sunElevationDeg: SUN_ELEVATION_MIN_DEG,
  });
  const nightState = getTimeOfDayState(draggedToBottom.timeOfDay);
  assert.equal(draggedToBottom.sunElevationDeg, SUN_ELEVATION_MIN_DEG);
  assert.equal(draggedToBottom.sunAzimuthDeg, 25);
  assert.equal(nightState.key, 'night');
  assert.equal(nightState.nightFactor, 1);
  assert.equal(nightState.windowGlow, 1);
  assert.equal(nightState.lanternGlow, 1);
  assert.equal(draggedToBottom.lightIntensity, nightState.lightIntensity);

  // Dragging back up to top restores bright noon daylight and extinguishes windows
  const draggedToTop = applyEnvironmentUpdate(draggedToBottom, {
    sunAzimuthDeg: 25,
    sunElevationDeg: SUN_ELEVATION_MAX_DEG,
  });
  const noonState = getTimeOfDayState(draggedToTop.timeOfDay);
  assert.equal(noonState.key, 'noon');
  assert.equal(noonState.nightFactor, 0);
  assert.equal(noonState.windowGlow, 0);
  assert.equal(draggedToTop.lightIntensity, noonState.lightIntensity);

  // Horizontal-only azimuth update preserves current time of day (e.g., dawn stays dawn)
  const rotatedDawn = applyEnvironmentUpdate(DEFAULT_BUILD_ENVIRONMENT_SETTINGS, {
    sunAzimuthDeg: -110,
  });
  assert.equal(rotatedDawn.timeOfDay, DEFAULT_BUILD_ENVIRONMENT_SETTINGS.timeOfDay);
  assert.equal(rotatedDawn.sunAzimuthDeg, -110);

  // Effective directional light elevation stays positive at night (moonlight from above, never underground)
  assert.equal(getEffectiveLightElevationDeg(26, 0), 26);
  assert.equal(getEffectiveLightElevationDeg(64, 0), 64);
  assert.equal(getEffectiveLightElevationDeg(16, 0.5), 16);
  assert.equal(getEffectiveLightElevationDeg(-10, 1), NIGHT_MOON_ELEVATION_DEG);
  assert.equal(getEffectiveLightElevationDeg(SUN_ELEVATION_MIN_DEG, 1), NIGHT_MOON_ELEVATION_DEG);
});


