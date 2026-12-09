import test from 'node:test';
import assert from 'node:assert/strict';
import { createSeededRandom } from '../render/random';
import {
  PENTATONIC_7_HZ,
  computeAmbientEventWeights,
  computeScaleNote,
  computeSpatialAudioParams,
  selectAmbientEvent,
  type CameraBasis,
  type SoundscapeAnchors,
} from './soundscape';

const TEST_CAMERA: CameraBasis = {
  position: { x: 0, y: 8, z: 14 },
  right: { x: 1, y: 0, z: 0 },
  forward: { x: 0, y: -0.45, z: -0.89 },
};

const RICH_ANCHORS: SoundscapeAnchors = {
  islandCenter: { x: 0, y: 0.5, z: 0 },
  blockCount: 47,
  boats: [{ x: -4.2, y: 0, z: 2.1 }, { x: 4.6, y: 0, z: -1.8 }],
  birds: [{ x: -1.2, y: 2.4, z: 0.5 }, { x: 2.1, y: 3.1, z: -0.8 }],
  eaves: [{ x: 1.5, y: 0.25, z: 1.2 }, { x: -2.0, y: 0, z: -0.4 }],
  streets: [{ x: 0.4, y: 0.8, z: 1.1 }],
  trees: [{ x: -1.8, y: 0.9, z: 0.7 }],
};

test('[S5] build and demolish share a 7-layer pentatonic scale ascending strictly with height y (0..6)', () => {
  assert.equal(PENTATONIC_7_HZ.length, 7);
  const rand = createSeededRandom(20261209);

  let prevPlaceHz = 0;
  let prevDemolishHz = 0;
  for (let y = 0; y <= 6; y++) {
    const place = computeScaleNote(y, 'place', -1, 1.0, rand);
    const demolish = computeScaleNote(y, 'demolish', -1, 1.0, rand);
    assert.equal(place.noteIndex, y);
    assert.equal(demolish.noteIndex, y);
    assert.ok(place.harmonicHz > prevPlaceHz, `place pitch must rise at y=${y}`);
    assert.ok(demolish.harmonicHz > prevDemolishHz, `demolish pitch must rise at y=${y}`);
    assert.ok(place.harmonicHz > demolish.harmonicHz, `demolish should sit lower than place at y=${y}`);
    prevPlaceHz = place.harmonicHz;
    prevDemolishHz = demolish.harmonicHz;
  }

  // Rapid repeated clicks (< 0.42s) step to a neighboring pentatonic note to avoid mechanical fatigue
  const rapid = computeScaleNote(2, 'place', 2, 0.15, createSeededRandom(12345));
  assert.ok(rapid.noteIndex === 1 || rapid.noteIndex === 3, `expected neighbor step, got ${rapid.noteIndex}`);

  // Out-of-range heights clamp cleanly
  assert.equal(computeScaleNote(-3, 'place', -1, 1.0, rand).noteIndex, 0);
  assert.equal(computeScaleNote(99, 'demolish', -1, 1.0, rand).noteIndex, 6);
});

test('[S5] 3D spatial projection maps left/right pan, distance attenuation, and air-absorption lowpass accurately', () => {
  const left = computeSpatialAudioParams({ x: -8, y: 1, z: 0 }, TEST_CAMERA);
  const center = computeSpatialAudioParams({ x: 0, y: 1, z: 0 }, TEST_CAMERA);
  const right = computeSpatialAudioParams({ x: 8, y: 1, z: 0 }, TEST_CAMERA);

  assert.ok(left.pan < -0.25, `left source should pan negative, got ${left.pan}`);
  assert.ok(Math.abs(center.pan) < 0.01, `center source should pan ~0, got ${center.pan}`);
  assert.ok(right.pan > 0.25, `right source should pan positive, got ${right.pan}`);
  assert.ok(Math.abs(left.pan + right.pan) < 1e-4, 'left/right pan should be symmetric');

  const near = computeSpatialAudioParams({ x: 0, y: 4, z: 8 }, TEST_CAMERA);
  const far = computeSpatialAudioParams({ x: 0, y: 1, z: -26 }, TEST_CAMERA);
  assert.ok(near.gain > far.gain, `near gain (${near.gain}) must exceed far gain (${far.gain})`);
  assert.ok(
    near.lowpassHz > far.lowpassHz,
    `near air-absorption cutoff (${near.lowpassHz}) must exceed far (${far.lowpassHz})`,
  );
});

test('[S5] four time-of-day soundscape profiles differentiate dawn/noon/dusk/night and obey anti-fatigue intervals', () => {
  const dawn = computeAmbientEventWeights(0.0, 0.0, 0.2, 0.2, RICH_ANCHORS);
  const noon = computeAmbientEventWeights(0.33, 0.0, 0.15, 0.2, RICH_ANCHORS);
  const dusk = computeAmbientEventWeights(0.67, 0.0, 0.2, 0.2, RICH_ANCHORS);
  const night = computeAmbientEventWeights(1.0, 0.0, 0.2, 0.2, RICH_ANCHORS);
  const stormNight = computeAmbientEventWeights(1.0, 0.92, 0.3, 0.8, RICH_ANCHORS);

  // Dawn: rooster + morning bird + boats; no night cricket or noon vendor
  assert.equal(dawn.timeKey, 'dawn');
  assert.ok(dawn.weights.rooster > 0);
  assert.ok(dawn.weights.morning_bird > 0);
  assert.equal(dawn.weights.night_cricket, 0);
  assert.equal(dawn.weights.street_vendor, 0);

  // Noon: street vendor clapper active; no rooster or crickets
  assert.equal(noon.timeKey, 'noon');
  assert.ok(noon.weights.street_vendor > 0);
  assert.equal(noon.weights.rooster, 0);
  assert.equal(noon.weights.night_cricket, 0);

  // Dusk: boat oar splashes lead + returning birds
  assert.equal(dusk.timeKey, 'dusk');
  assert.ok(dusk.weights.oar_splash >= dusk.weights.returning_bird);
  assert.ok(dusk.weights.returning_bird > 0);
  assert.equal(dusk.weights.rooster, 0);

  // Night: sparse crickets on dry night; heavy storm suppresses crickets and emphasizes eaves drips
  assert.equal(night.timeKey, 'night');
  assert.ok(night.weights.night_cricket > 0);
  assert.equal(night.weights.rooster, 0);
  assert.equal(night.weights.street_vendor, 0);
  assert.equal(stormNight.weights.night_cricket, 0);
  assert.ok(stormNight.weights.eave_drip > 0.4);

  // Anti-fatigue sparse intervals (>= 5.0s min gap, >= 8.5s max gap)
  for (const prof of [dawn, noon, dusk, night, stormNight]) {
    assert.ok(prof.minIntervalSec >= 5.0, `${prof.timeKey} min interval too dense: ${prof.minIntervalSec}`);
    assert.ok(prof.maxIntervalSec >= 8.5, `${prof.timeKey} max interval too dense: ${prof.maxIntervalSec}`);
  }
});

test('[S5] selectAmbientEvent is deterministic, never repeats rooster/vendor consecutively, and stays silent on empty island', () => {
  const dawn = computeAmbientEventWeights(0.0, 0.0, 0.2, 0.2, RICH_ANCHORS);
  const evtA = selectAmbientEvent(dawn, RICH_ANCHORS, TEST_CAMERA, null, createSeededRandom(999));
  const evtB = selectAmbientEvent(dawn, RICH_ANCHORS, TEST_CAMERA, null, createSeededRandom(999));
  assert.deepEqual(evtA, evtB);
  assert.ok(evtA !== null);

  // Rooster must never repeat back-to-back
  const rand = createSeededRandom(2026);
  for (let i = 0; i < 20; i++) {
    const afterRooster = selectAmbientEvent(dawn, RICH_ANCHORS, TEST_CAMERA, 'rooster', rand);
    assert.ok(afterRooster && afterRooster.kind !== 'rooster', 'rooster should never repeat consecutively');
  }

  // Empty island emits zero village ambient events
  const emptyAnchors: SoundscapeAnchors = {
    islandCenter: { x: 0, y: 0, z: 0 },
    blockCount: 0,
    boats: [],
    birds: [],
    eaves: [],
    streets: [],
    trees: [],
  };
  const emptyProfile = computeAmbientEventWeights(0.0, 0.0, 0.2, 0.2, emptyAnchors);
  assert.equal(selectAmbientEvent(emptyProfile, emptyAnchors, TEST_CAMERA, null, rand), null);
});
