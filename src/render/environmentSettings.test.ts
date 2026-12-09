import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
  getTimeOfDayState,
  normalizeBuildEnvironmentSettings,
} from './environmentSettings';

test('time-of-day state covers morning, noon, dusk, and night', () => {
  assert.equal(getTimeOfDayState(0).label, '晨');
  assert.equal(getTimeOfDayState(0.33).label, '午');
  assert.equal(getTimeOfDayState(0.67).label, '暮');
  assert.equal(getTimeOfDayState(1).label, '夜');
  assert.equal(getTimeOfDayState(1).nightFactor, 1);
});

test('time-of-day lighting interpolates smoothly and clamps invalid values', () => {
  const morning = getTimeOfDayState(0.2);
  const noon = getTimeOfDayState(0.33);
  assert.ok(morning.sunElevationDeg > 24 && morning.sunElevationDeg < noon.sunElevationDeg);

  assert.equal(getTimeOfDayState(-1).label, '晨');
  assert.equal(getTimeOfDayState(Number.NaN).label, '晨');
  assert.equal(
    normalizeBuildEnvironmentSettings({
      ...DEFAULT_BUILD_ENVIRONMENT_SETTINGS,
      timeOfDay: 2,
    }).timeOfDay,
    1,
  );
});
