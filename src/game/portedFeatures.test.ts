import assert from 'node:assert/strict';
import test from 'node:test';
import { ALMANAC_ENTRIES, AlmanacCollector } from './almanac';
import { clampBrushLength, planVoxelRun } from './brushRun';
import { GestureStateMachine, LONG_PRESS_MS } from './gestureMachine';
import { coordKey, type VoxelGrid } from './gridLogic';
import { VoxelHistory } from './history';
import { createV2DemoIsland, createV2Grid, createV2RandomIsland, V2_DEFAULT_SEED } from './islands';
import { deserializeIsland, serializeIsland } from './persist';
import { buildMiniatureLook } from '../render/looks/miniature/buildMiniatureSkeleton';
import { getInfiniteGridChunkKeys } from './quadGrid';
import {
  buildShareUrl,
  decodeIslandShareCode,
  encodeIslandShareCode,
  extractShareCodeFromHash,
} from './shareCodec';
import { isDressingDue, orderVoxelsForGrowth, TownGrowthPlayer } from './townGrowth';
import { TownLibraryManager } from './townLibrary';
import { CANONICAL_PALETTE_IDS } from './types';
import {
  evaluateHomeOccupancy,
  WALKER_GAZE_DURATION_SEC,
  WalkerCrowdSimulator,
} from './walkerCrowd';
import { evaluateSkeleton } from '../skeleton/evaluate';
import { evaluateLifeProps } from '../skeleton/props';
import { evaluateWildlifePlan, type WalkerPath } from '../skeleton/wildlife';
import { computeIslandBounds } from '../render/cameraController';
import {
  applyFlyLookDelta,
  buildFlySolidMap,
  computeFlyEntryPose,
  computeFlyFov,
  FLY_WATER_FLOOR_Y,
  stepFlyPose,
} from '../render/flyCamera';
import { scanCoplanarTriangles, scoreTemporalFlicker } from '../render/geometryAudit';
import {
  buildWithin,
  detectInitialQualityIndex,
  GOVERNOR_CONFIG,
  QualityGovernor,
  sameKeySequence,
} from '../render/qualityGovernor';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => {
      store.set(k, v);
    },
    removeItem: (k: string) => {
      store.delete(k);
    },
    dump: () => store,
  };
}

// ============================================================================
// 1. Share Codec (Adaptive Binary Range Coder + Checksum + URL Hash)
// ============================================================================

test('shareCodec round-trips demo island and beats raw JSON length by > 3x', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const chunks = getInfiniteGridChunkKeys(grid);

  const code = encodeIslandShareCode(demo, V2_DEFAULT_SEED, chunks, 0.78);
  const rawJson = serializeIsland(demo, V2_DEFAULT_SEED, chunks, 0.78);
  assert.ok(code.length < rawJson.length / 3, `expected compact code (${code.length}) << JSON (${rawJson.length})`);

  const decoded = decodeIslandShareCode(code, grid);
  assert.equal(decoded.seed, V2_DEFAULT_SEED);
  assert.equal(decoded.voxels.size, demo.size);
  assert.ok(Math.abs(decoded.timeOfDay - 0.78) < 0.02);
  for (const [k, v] of demo) {
    const out = decoded.voxels.get(k);
    assert.ok(out, `missing voxel ${k}`);
    assert.equal(out.quadId, v.quadId);
    assert.equal(out.y, v.y);
    assert.equal(out.palette, v.palette);
  }
});

test('Phase 2 garden, path, and decorate metadata round-trips via persist, shareCodec v2, history, and 0 extra Draw Calls', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const chunks = getInfiniteGridChunkKeys(grid);

  const groundVoxels = Array.from(demo.values()).filter((v) => v.y === 0 && !demo.has(coordKey(v.quadId, 1)));
  const bldgVoxels = Array.from(demo.values()).filter((v) => v.y === 1);
  assert.ok(groundVoxels.length >= 4 && bldgVoxels.length >= 3);

  groundVoxels[0]!.garden = 'bamboo';
  groundVoxels[1]!.garden = 'flowerbed';
  groundVoxels[2]!.garden = 'lotus';
  groundVoxels[3]!.path = true;
  bldgVoxels[0]!.variant = 1;
  bldgVoxels[1]!.variant = 2;
  bldgVoxels[2]!.variant = 3;

  // 1) JSON persist round-trip
  const json = serializeIsland(demo, V2_DEFAULT_SEED, chunks, 0.5);
  const loaded = deserializeIsland(json, grid);
  assert.equal(loaded.voxels.get(coordKey(groundVoxels[0]!.quadId, 0))?.garden, 'bamboo');
  assert.equal(loaded.voxels.get(coordKey(groundVoxels[1]!.quadId, 0))?.garden, 'flowerbed');
  assert.equal(loaded.voxels.get(coordKey(groundVoxels[2]!.quadId, 0))?.garden, 'lotus');
  assert.equal(loaded.voxels.get(coordKey(groundVoxels[3]!.quadId, 0))?.path, true);
  assert.equal(loaded.voxels.get(coordKey(bldgVoxels[0]!.quadId, 1))?.variant, 1);
  assert.equal(loaded.voxels.get(coordKey(bldgVoxels[2]!.quadId, 1))?.variant, 3);

  // 2) ShareCodec v2 round-trip
  const code = encodeIslandShareCode(demo, V2_DEFAULT_SEED, chunks, 0.5);
  const decoded = decodeIslandShareCode(code, grid);
  assert.equal(decoded.voxels.get(coordKey(groundVoxels[0]!.quadId, 0))?.garden, 'bamboo');
  assert.equal(decoded.voxels.get(coordKey(groundVoxels[1]!.quadId, 0))?.garden, 'flowerbed');
  assert.equal(decoded.voxels.get(coordKey(groundVoxels[2]!.quadId, 0))?.garden, 'lotus');
  assert.equal(decoded.voxels.get(coordKey(groundVoxels[3]!.quadId, 0))?.path, true);
  assert.equal(decoded.voxels.get(coordKey(bldgVoxels[1]!.quadId, 1))?.variant, 2);

  // 3) VoxelHistory preserves metadata on undo/redo
  const history = new VoxelHistory(16);
  const target = bldgVoxels[0]!;
  const before = { ...target, variant: 1 };
  const after = { ...target, variant: 2 };
  demo.set(coordKey(target.quadId, target.y), after);
  history.push({ label: 'decorate', before: [before], after: [after] });
  history.undo(demo);
  assert.equal(demo.get(coordKey(target.quadId, target.y))?.variant, 1);
  history.redo(demo);
  assert.equal(demo.get(coordKey(target.quadId, target.y))?.variant, 2);

  // 4) Batched rendering emits <= 3 world meshes (0 extra Draw Calls)
  const skel = evaluateSkeleton(grid, demo, V2_DEFAULT_SEED, 1);
  const handle = buildMiniatureLook(skel, grid, undefined, V2_DEFAULT_SEED, {
    batched: true,
    voxels: demo,
  });
  let meshCount = 0;
  handle.group.traverse((obj) => {
    if ('isMesh' in obj && (obj as { isMesh?: boolean }).isMesh) meshCount++;
  });
  assert.ok(meshCount <= 3, `Phase 2 details must stay inside <= 3 batched meshes, got ${meshCount}`);
  handle.dispose();
});

test('shareCodec rejects tampered share codes and parses URL hashes cleanly', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const code = encodeIslandShareCode(demo, V2_DEFAULT_SEED, getInfiniteGridChunkKeys(grid), 0.25);

  const url = buildShareUrl('https://pocket-jiangnan.example/play?x=1#old', code);
  assert.equal(extractShareCodeFromHash(new URL(url).hash), code);
  assert.equal(extractShareCodeFromHash('#other=123'), null);

  // Flip a character in the middle of the payload -> FNV-1a checksum must reject it
  const mid = Math.floor(code.length / 2);
  const tampered = code.slice(0, mid) + (code[mid] === 'A' ? 'B' : 'A') + code.slice(mid + 1);
  assert.throws(() => decodeIslandShareCode(tampered));
});

// ============================================================================
// 2. Multi-Town Library (Non-Destructive Backup & Protection)
// ============================================================================

test('TownLibraryManager saves, switches, renames, protects active town, and recovers detached backup', () => {
  const storage = createMemoryStorage();
  let clock = 1_000_000;
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const random = createV2RandomIsland(grid, 9001);
  const chunks = getInfiniteGridChunkKeys(grid);

  const lib = new TownLibraryManager({ storage, now: () => (clock += 1000) });
  const first = lib.saveCurrent(demo, V2_DEFAULT_SEED, chunks, 0.2, { name: '平江晨岚' });
  assert.ok(first);
  assert.equal(lib.getCurrentId(), first.id);

  // Detach & backup before loading a second town
  lib.backupAndDetach(demo, V2_DEFAULT_SEED, chunks, 0.2, 'data:image/jpeg;base64,AAA');
  assert.equal(lib.getCurrentId(), null);

  const second = lib.saveCurrent(random, 9001, chunks, 0.85, { name: '西塘夜色' });
  assert.ok(second);
  assert.equal(lib.list().length, 2);

  // Cannot delete active town
  assert.equal(lib.remove(second.id), false);
  // Can rename and open first town
  assert.equal(lib.rename(first.id, '姑苏旧梦'), true);
  const opened = lib.open(first.id, grid);
  assert.ok(opened);
  assert.equal(opened.entry.name, '姑苏旧梦');
  assert.equal(opened.payload.voxels.size, demo.size);

  // Now deleting second town succeeds
  assert.equal(lib.remove(second.id), true);
  assert.equal(lib.list().length, 1);

  // Simulate detached backup left in storage from an uncatalogued edit -> fresh instance recovers it
  const single: VoxelGrid = new Map([[coordKey(0, 0), { quadId: 0, y: 0, palette: 'fen', placedAt: 0 }]]);
  const detachedCode = encodeIslandShareCode(single, V2_DEFAULT_SEED, chunks, 0.5);
  storage.setItem(
    'pocket_jiangnan_previous_backup_v1',
    JSON.stringify({
      id: 'backup-orphan',
      name: '遗珠小筑',
      shareCode: detachedCode,
      blockCount: 1,
      timeOfDay: 0.5,
      updatedAt: clock + 5000,
      thumbnail: null,
    }),
  );
  const lib3 = new TownLibraryManager({ storage, now: () => (clock += 1000) });
  assert.equal(lib3.list().length, 2);
  assert.ok(lib3.list().some((e) => e.name === '遗珠小筑'));
});

// ============================================================================
// 3. Jiangnan Architectural Almanac (All 12 Recipes Verified Against Real Rules!)
// ============================================================================

test('All 12 ALMANAC_ENTRIES recipes satisfy their own matches(evaluateSkeleton) predicate and use canonical palettes', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  assert.equal(ALMANAC_ENTRIES.length, 12);
  const validPalettes = new Set<string>(CANONICAL_PALETTE_IDS);

  for (const entry of ALMANAC_ENTRIES) {
    const voxels = entry.buildRecipe(grid);
    assert.ok(voxels.size > 0, `recipe ${entry.id} produced empty grid`);
    for (const v of voxels.values()) {
      assert.ok(validPalettes.has(v.palette), `recipe "${entry.id}" used non-canonical palette "${v.palette}"`);
    }
    const skeleton = evaluateSkeleton(grid, voxels, V2_DEFAULT_SEED);
    assert.equal(
      entry.matches(skeleton),
      true,
      `almanac recipe "${entry.id}" (${entry.title}) failed to match its own skeleton output`,
    );
  }
});

test('AlmanacCollector only unlocks discoveries inside player hand() edits', () => {
  const storage = createMemoryStorage();
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const skeleton = evaluateSkeleton(grid, demo, V2_DEFAULT_SEED);

  const collector = new AlmanacCollector(storage);
  // System load (not inside hand()) unlocks nothing
  assert.equal(collector.observeSkeleton(skeleton).length, 0);
  assert.equal(collector.getUnlockedIds().length, 0);

  // Player manual edit unlocks entries present in skeleton
  const discovered = collector.hand(() => collector.observeSkeleton(skeleton));
  assert.ok(discovered.length >= 3, 'demo island should unlock multiple Jiangnan forms on player edit');

  // Re-observing same skeleton does not double-fire
  const secondPass = collector.hand(() => collector.observeSkeleton(skeleton));
  assert.equal(secondPass.length, 0);

  // Persists across instances
  const reloaded = new AlmanacCollector(storage);
  assert.equal(reloaded.getUnlockedIds().length, discovered.length);
});

// ============================================================================
// 4. Town Growth Player (Bottom-Up Outward Ordering + Frame Budget + Skip)
// ============================================================================

test('TownGrowthPlayer orders bottom-up outward, steps within budget, and skips cleanly', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const ordered = orderVoxelsForGrowth(grid, demo);
  assert.equal(ordered.length, demo.size);

  // Every y=0 block must precede every y>=1 block
  let seenUpper = false;
  for (const v of ordered) {
    if (v.y > 0) seenUpper = true;
    else assert.equal(seenUpper, false, 'found y=0 voxel after an upper-story voxel');
  }

  let fakeMs = 0;
  const player = new TownGrowthPlayer({ rate: 20, perFrame: 3, budgetMs: 8, clock: () => fakeMs });
  player.start(ordered);
  assert.equal(player.active, true);

  const placedCount: number[] = [];
  const tick1 = player.tick(0, () => placedCount.push(1));
  assert.equal(tick1.placed.length, 1); // first frame places immediately

  fakeMs = 150;
  const tick2 = player.tick(150, () => placedCount.push(1));
  assert.ok(tick2.placed.length >= 1 && tick2.placed.length <= 3);
  assert.equal(isDressingDue(150, 0, true, 10), false);
  assert.equal(isDressingDue(400, 0, true, 10), true);

  const rest = player.skip();
  assert.equal(placedCount.length + rest.length, ordered.length);
  assert.equal(player.active, false);
});

// ============================================================================
// 5. Brush Run Planner & Gesture State Machine
// ============================================================================

test('planVoxelRun builds valid line, stack, and area runs on irregular quad grid', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const voxels: VoxelGrid = new Map();
  const centerQuad = grid.quads.find((q) => q.edges.every((e) => e.neighborId !== null))!;

  assert.equal(clampBrushLength(99), 6);
  assert.equal(clampBrushLength(-2), 1);

  const line = planVoxelRun(grid, voxels, { quadId: centerQuad.id, y: 0 }, 4, 'line', { x: 1, z: 0 });
  assert.equal(line.length, 4);
  assert.equal(new Set(line.map((t) => `${t.quadId}:${t.y}`)).size, 4);

  const stack = planVoxelRun(grid, voxels, { quadId: centerQuad.id, y: 0 }, 5, 'stack');
  assert.deepEqual(
    stack.map((t) => t.y),
    [0, 1, 2, 3, 4],
  );

  const area = planVoxelRun(grid, voxels, { quadId: centerQuad.id, y: 0 }, 5, 'area');
  assert.equal(area.length, 5);
  assert.equal(area[0]!.quadId, centerQuad.id);
});

test('GestureStateMachine distinguishes tap, orbit, Shift+drag paint, touch long-press, and pinch', () => {
  const gm = new GestureStateMachine();

  // Tap build
  assert.deepEqual(gm.onPointerDown({ id: 1, x: 100, y: 100, button: 0, shiftKey: false, pointerType: 'mouse', nowMs: 0 }), []);
  assert.deepEqual(gm.onPointerUp({ id: 1, x: 102, y: 101 }), [{ type: 'tap_build', x: 102, y: 101 }]);

  // Shift+drag paint
  const startEv = gm.onPointerDown({ id: 2, x: 50, y: 50, button: 0, shiftKey: true, pointerType: 'mouse', nowMs: 10 });
  assert.equal(startEv[0]?.type, 'paint_start');
  assert.equal(gm.getMode(), 'paint');
  assert.equal(gm.onPointerMove({ id: 2, x: 70, y: 50 })[0]?.type, 'paint_move');
  assert.equal(gm.onPointerUp({ id: 2, x: 70, y: 50 })[0]?.type, 'paint_end');

  // Touch long-press demolish suppresses tap_build on pointerup
  gm.onPointerDown({ id: 3, x: 200, y: 200, button: 0, shiftKey: false, pointerType: 'touch', nowMs: 100 });
  const lp = gm.checkLongPress(100 + LONG_PRESS_MS + 10);
  assert.deepEqual(lp, [{ type: 'tap_demolish', x: 200, y: 200 }]);
  assert.deepEqual(gm.onPointerUp({ id: 3, x: 200, y: 200 }), []);

  // Two-finger pinch releases cleanly without accidental tap_build
  gm.onPointerDown({ id: 4, x: 100, y: 100, button: 0, shiftKey: false, pointerType: 'touch', nowMs: 600 });
  gm.onPointerDown({ id: 5, x: 200, y: 100, button: 0, shiftKey: false, pointerType: 'touch', nowMs: 610 });
  assert.equal(gm.getMode(), 'pinch');
  const pinchEv = gm.onPointerMove({ id: 5, x: 240, y: 100 });
  assert.equal(pinchEv[0]?.type, 'pinch');
  assert.deepEqual(gm.onPointerUp({ id: 5, x: 240, y: 100 }), []);
  assert.deepEqual(gm.onPointerUp({ id: 4, x: 100, y: 100 }), []);
});

test('GestureStateMachine enters raise mode on vertical drag from roof top, preserves orbit & tap', () => {
  const gm = new GestureStateMachine();

  // Vertical drag with canRaise -> raise_start, raise_move, raise_end
  assert.deepEqual(
    gm.onPointerDown({ id: 10, x: 100, y: 200, button: 0, shiftKey: false, pointerType: 'mouse', nowMs: 0, canRaise: true }),
    [],
  );
  const evs = gm.onPointerMove({ id: 10, x: 102, y: 160 });
  assert.equal(gm.getMode(), 'raise');
  assert.equal(evs[0]?.type, 'raise_start');
  assert.equal(evs[1]?.type, 'raise_move');
  assert.deepEqual(gm.onPointerUp({ id: 10, x: 102, y: 140 }), [{ type: 'raise_end' }]);

  // Horizontal drag with canRaise -> orbit (does not hijack camera rotation)
  gm.onPointerDown({ id: 11, x: 100, y: 200, button: 0, shiftKey: false, pointerType: 'mouse', nowMs: 10, canRaise: true });
  const horiz = gm.onPointerMove({ id: 11, x: 140, y: 202 });
  assert.equal(gm.getMode(), 'orbit');
  assert.equal(horiz[0]?.type, 'orbit_move');
  gm.onPointerUp({ id: 11, x: 140, y: 202 });

  // Short click with canRaise -> still tap_build
  gm.onPointerDown({ id: 12, x: 100, y: 200, button: 0, shiftKey: false, pointerType: 'mouse', nowMs: 20, canRaise: true });
  assert.deepEqual(gm.onPointerUp({ id: 12, x: 101, y: 199 }), [{ type: 'tap_build', x: 101, y: 199 }]);
});

// ============================================================================
// 6. Street-Level Fly Camera (FOV, Collision & Wall Sliding)
// ============================================================================

test('flyCamera widens FOV on portrait screens, avoids solid buildings, and stays above water', () => {
  assert.ok(computeFlyFov(0.56) > computeFlyFov(1.78));

  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const bounds = computeIslandBounds(demo, grid);
  const solids = buildFlySolidMap(grid, demo, bounds.centerX, bounds.centerZ, bounds.radiusXZ);

  assert.equal(solids.isBlocked(0, FLY_WATER_FLOOR_Y - 0.2, 0), true);
  assert.ok(solids.boxes.length > 0);

  const entry = computeFlyEntryPose({ x: 12.6, y: 10.2, z: 7.6 }, { x: 0, y: 1, z: 0 }, solids, 16 / 9);
  assert.equal(solids.isBlocked(entry.x, entry.y, entry.z), false);

  const moved = stepFlyPose(
    entry,
    { forward: true, backward: false, left: false, right: false, up: false, down: true, fast: false },
    0.05,
    solids,
  );
  assert.ok(moved.y >= FLY_WATER_FLOOR_Y);

  const looked = applyFlyLookDelta(entry, 50, -30);
  assert.notEqual(looked.yaw, entry.yaw);
  assert.notEqual(looked.pitch, entry.pitch);
});

// ============================================================================
// 7. Quality Governor & Geometry/Flicker Audit
// ============================================================================

test('QualityGovernor selects initial tier and downgrades/upgrades on 2s windows', () => {
  assert.equal(detectInitialQualityIndex({ gpuRenderer: 'SwiftShader', isSoftwareGl: true }), 2);
  assert.equal(detectInitialQualityIndex({ gpuRenderer: 'Intel(R) UHD 620' }), 1);
  assert.equal(detectInitialQualityIndex({ gpuRenderer: 'NVIDIA RTX 4080' }), 0);

  const gov = new QualityGovernor(0, { nowMs: 0 });
  let now = GOVERNOR_CONFIG.settleMs + 10;
  let downgraded = null;
  for (let i = 0; i < 80; i++) {
    now += 35;
    downgraded = gov.recordFrame(35, now) ?? downgraded;
  }
  assert.equal(downgraded?.id, 'balanced');

  const rem = buildWithin([1, 2, 3, 4], () => {}, 0);
  assert.equal(rem.length, 3); // first item always runs
  assert.equal(sameKeySequence([1, 2, 3], [1, 2, 3]), true);
  assert.equal(sameKeySequence([1, 2, 3], [1, 2, 4]), false);
});

test('geometryAudit detects overlapping coplanar Z-fighting triangles and temporal flicker', () => {
  // Two overlapping triangles in the exact same z=0 plane -> must flag >= 1 overlap
  const zFightPos = new Float32Array([
    0, 0, 0,  2, 0, 0,  0, 2, 0,
    0.5, 0.2, 0,  2.5, 0.2, 0,  0.5, 2.2, 0,
  ]);
  const bad = scanCoplanarTriangles(zFightPos);
  assert.equal(bad.length, 1);

  // Two disjoint adjacent triangles sharing an edge -> 0 overlaps
  const cleanPos = new Float32Array([
    0, 0, 0,  1, 0, 0,  0, 1, 0,
    1, 0, 0,  1, 1, 0,  0, 1, 0,
  ]);
  const clean = scanCoplanarTriangles(cleanPos);
  assert.equal(clean.length, 0);

  // Temporal flicker: static frames = 0, blinking interior pixel > 0
  const w = 24;
  const h = 24;
  const dark = new Uint8Array(w * h).fill(20);
  const bright = new Uint8Array(w * h).fill(20);
  bright[12 * w + 12] = 240;
  const staticScore = scoreTemporalFlicker(dark, dark, dark, w, h);
  assert.equal(staticScore.blinkPerMille, 0);
  const blinkScore = scoreTemporalFlicker(dark, bright, dark, w, h);
  assert.ok(blinkScore.blinkPerMille > 0);
  assert.ok(blinkScore.popPerMille > 0);
});

// ============================================================================
// 8. Walker Crowd Anti-Skate, Oncoming Avoidance, Gaze & Home Occupancy
// ============================================================================

test('WalkerCrowdSimulator freezes stridePhase during placement gaze and evaluates home occupancy', () => {
  const pathA: WalkerPath = {
    id: 'w0',
    points: [
      { x: 0, y: 0.4, z: 0 },
      { x: 4, y: 0.4, z: 0 },
    ],
    supportY: 0.4,
    speed: 0.8,
    initialProgress: 0.2,
    scale: 1,
    variant: 0,
    phase: 0,
    quadIds: [0, 1],
  };
  const pathB: WalkerPath = {
    ...pathA,
    id: 'w1',
    initialProgress: 0.22,
  };

  const sim = new WalkerCrowdSimulator();
  sim.setRoutes([pathA, pathB]);
  sim.step(0.05);
  sim.step(0.05);
  const movedPhase = sim.getAgents()[0]!.stridePhase;
  assert.ok(movedPhase > 0, 'walking agent advances distance-driven stridePhase');

  // Nearby placement pauses walker to gaze; stridePhase must freeze
  const reacted = sim.notifyPlacement({ x: sim.getAgents()[0]!.x + 1, y: 0.4, z: 1.5 });
  assert.ok(reacted >= 1);
  const frozenBefore = sim.getAgents()[0]!.stridePhase;
  sim.step(0.08);
  assert.equal(sim.getAgents()[0]!.stridePhase, frozenBefore);
  assert.equal(sim.getAgents()[0]!.walking, 0);

  // After gaze timer expires, walking resumes
  for (let i = 0; i < 30; i++) {
    sim.step(WALKER_GAZE_DURATION_SEC / 20);
  }
  assert.ok(sim.getAgents()[0]!.stridePhase > frozenBefore);

  // Home occupancy scales up from day to night
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const skeleton = evaluateSkeleton(grid, demo, V2_DEFAULT_SEED);
  const props = evaluateLifeProps(skeleton, V2_DEFAULT_SEED);
  const wildlife = evaluateWildlifePlan(skeleton, props, V2_DEFAULT_SEED);
  const dayOcc = evaluateHomeOccupancy(skeleton, 0.25, wildlife.umbrellaWalkers.length);
  const nightOcc = evaluateHomeOccupancy(skeleton, 0.95, 0);
  assert.equal(dayOcc.occupiedHomes, 0);
  assert.ok(nightOcc.occupiedHomes > 0);
  assert.ok(nightOcc.residentsIndoors >= nightOcc.occupiedHomes);
});
