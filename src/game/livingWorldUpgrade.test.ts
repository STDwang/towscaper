import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createV2DemoIsland, createV2Grid, V2_DEFAULT_SEED } from './islands';
import { BoatTrafficSimulator, MAX_CANAL_BOATS, MAX_SAILBOATS } from './boatTraffic';
import {
  buildTownNavGraph,
  findNavPath,
  MAX_ANIMATED_DOORS,
  MAX_TOWN_RESIDENTS,
  TownLifeSimulator,
} from './townLife';
import {
  computeBirdOrbitPose,
  JiangnanEcologySimulator,
  MAX_ALLEY_CATS,
  MAX_DUCKS,
  MAX_KOI,
  MAX_SWALLOWS,
  startSmoothBirdLanding,
  startSmoothBirdTakeoff,
  stepBirdFlight,
  type BirdFlightMotion,
  type IslandBoundsLike,
} from './wildlifeEcology';
import { evaluateSkeleton } from '../skeleton/evaluate';
import { createInstancedLivingWorld, LIVING_SPECIES } from '../render/dressing/livingWorld';

function buildDemoSkeleton() {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const voxels = createV2DemoIsland(grid);
  const skeleton = evaluateSkeleton(grid, voxels, V2_DEFAULT_SEED);
  let sumX = 0;
  let sumZ = 0;
  let count = 0;
  let maxY = 2.0;
  for (const p of skeleton.plinths) {
    for (const c of p.corners) {
      sumX += c.x;
      sumZ += c.z;
      count++;
    }
  }
  for (const w of skeleton.walls) {
    const top = w.a.y + w.height;
    if (top > maxY) maxY = top;
  }
  const cx = sumX / Math.max(1, count);
  const cz = sumZ / Math.max(1, count);
  let maxR = 2.4;
  for (const p of skeleton.plinths) {
    for (const c of p.corners) {
      const r = Math.hypot(c.x - cx, c.z - cz);
      if (r > maxR) maxR = r;
    }
  }
  const bounds: IslandBoundsLike = { centerX: cx, centerZ: cz, radiusXZ: maxR, maxY };
  return { grid, voxels, skeleton, bounds };
}

// ============================================================================
// 1. Phase 1 & 2: Street Navigation Graph, Animated Hinged Doors & Multi-Role Residents
// ============================================================================

test('buildTownNavGraph extracts ground doors, connected street nodes, and semantic POIs', () => {
  const { skeleton } = buildDemoSkeleton();
  const graph = buildTownNavGraph(skeleton);

  assert.ok(graph.nodes.length >= 4, 'demo island should have walkable open plinth nodes');
  assert.ok(graph.doors.length >= 1, 'demo island should have animated ground-floor doors');
  assert.ok(graph.doors.length <= MAX_ANIMATED_DOORS, 'door count respects cap');
  assert.ok(graph.pois.length >= 1, 'demo island should have semantic activity POIs');

  // Verify BFS pathing between two connected nodes returns valid sequential neighbors
  const nodeWithNbr = graph.nodes.find((n) => n.neighbors.length > 0);
  assert.ok(nodeWithNbr, 'at least one street node has walkable neighbors');
  const targetIdx = nodeWithNbr.neighbors[0]!;
  const path = findNavPath(graph, nodeWithNbr.id, targetIdx);
  assert.ok(path && path.length >= 2, 'BFS should find path to connected neighbor');
  assert.equal(path[0], nodeWithNbr.id);
  assert.equal(path[path.length - 1], targetIdx);

  // Verify every door's hingePos lies half a door width away from centerPos along localX
  for (const d of graph.doors) {
    const dist = Math.hypot(d.hingePos.x - d.centerPos.x, d.hingePos.z - d.centerPos.z);
    assert.ok(
      Math.abs(dist - d.width * 0.5) < 0.02,
      `door hinge must sit at width/2 from door center (got ${dist}, expected ${d.width * 0.5})`,
    );
  }
});

test('TownLifeSimulator drives hinged doors, building entry/exit, multi-role residents, and determinism', () => {
  const { skeleton } = buildDemoSkeleton();

  const simA = new TownLifeSimulator();
  const simB = new TownLifeSimulator();
  simA.rebuild(skeleton);
  simB.rebuild(skeleton);

  assert.ok(simA.getResidents().length >= 2, 'demo island spawns multiple residents');
  assert.ok(simA.getResidents().length <= MAX_TOWN_RESIDENTS, 'resident count respects cap');

  const roles = new Set(simA.getResidents().map((r) => r.role));
  assert.ok(roles.size >= 2, `should spawn diverse Jiangnan roles (got ${[...roles].join(',')})`);

  let sawDoorOpen = false;
  let sawDoorClose = false;
  let sawEnterOrExit = false;
  let sawWalking = false;
  let sawActivity = false;
  const maxOpenSeen = new Map<string, number>();

  for (let i = 0; i < 650; i++) {
    // Switch to dusk/night halfway through to encourage indoor returns & door swings
    const tod = i < 325 ? 0.25 : 0.72;
    simA.step(0.08, tod, 0.15);
    simB.step(0.08, tod, 0.15);

    for (const d of simA.getDoors()) {
      const prevMax = maxOpenSeen.get(d.id) ?? 0;
      if (d.openAngle > prevMax) maxOpenSeen.set(d.id, d.openAngle);
      if (d.openAngle > 0.35) sawDoorOpen = true;
      if (prevMax > 0.35 && d.openAngle < 0.08) sawDoorClose = true;
    }

    for (const r of simA.getResidents()) {
      if (r.phase === 'walking') sawWalking = true;
      if (r.phase === 'activity') sawActivity = true;
    }

    const evA = simA.drainEvents();
    simB.drainEvents();
    for (const ev of evA) {
      if (ev.type === 'enter_home' || ev.type === 'exit_home') sawEnterOrExit = true;
    }
  }

  assert.ok(sawWalking, 'residents walk along street graph');
  assert.ok(sawActivity || sawEnterOrExit, 'residents engage in activities or enter/exit buildings');
  assert.ok(sawDoorOpen, 'doors smoothly swing open when residents pass through');
  assert.ok(sawDoorClose, 'doors smoothly close after residents pass through');
  assert.ok(sawEnterOrExit, 'enter_home or exit_home events are emitted');

  // Strict determinism check across two independent simulations
  const resA = simA.getResidents();
  const resB = simB.getResidents();
  assert.equal(resA.length, resB.length);
  for (let i = 0; i < resA.length; i++) {
    assert.ok(Math.abs(resA[i]!.x - resB[i]!.x) < 1e-6);
    assert.ok(Math.abs(resA[i]!.z - resB[i]!.z) < 1e-6);
    assert.equal(resA[i]!.phase, resB[i]!.phase);
  }

  // Placement gaze reaction check
  const visibleResident = resA.find((r) => r.visible && r.phase !== 'indoors');
  if (visibleResident) {
    const reacted = simA.notifyPlacement({
      x: visibleResident.x + 0.5,
      y: visibleResident.y,
      z: visibleResident.z + 0.5,
    });
    assert.ok(reacted >= 1, 'nearby visible residents turn to look at newly placed blocks');
  }
});

// ============================================================================
// 2. Phase 2: Canal Boat Docking Lifecycle & Wind-Driven Outer Sailboats
// ============================================================================

test('BoatTrafficSimulator runs canal boat docking lifecycle and wind-responsive outer sailboats', () => {
  const { skeleton } = buildDemoSkeleton();
  const simA = new BoatTrafficSimulator();
  const simB = new BoatTrafficSimulator();
  simA.rebuild(skeleton);
  simB.rebuild(skeleton);

  assert.ok(simA.getCanalBoats().length >= 2 && simA.getCanalBoats().length <= MAX_CANAL_BOATS);
  assert.equal(simA.getSailboats().length, MAX_SAILBOATS);

  const observedPhases = new Set<string>();
  let totalWakeEvents = 0;

  for (let i = 0; i < 900; i++) {
    simA.step(0.08, 0.35);
    simB.step(0.08, 0.35);
    for (const b of simA.getCanalBoats()) {
      observedPhases.add(b.phase);
    }
    totalWakeEvents += simA.drainWakeEvents().length;
    simB.drainWakeEvents();
  }

  assert.ok(totalWakeEvents > 5, 'moving canal boats emit stern wake ripple events');
  if (simA.getBerths().length > 0) {
    assert.ok(observedPhases.has('arriving'), 'canal boats arrive toward docks');
    assert.ok(
      observedPhases.has('berthing') || observedPhases.has('docked'),
      `canal boats berth and dock at river docks (phases: ${[...observedPhases].join(',')})`,
    );
  } else {
    assert.ok(observedPhases.has('cruising'), 'fallback to scenic cruising when no docks exist');
  }

  // Sailboats maintain wide clearance from every plinth and respond to wind strength
  const lowWindSim = new BoatTrafficSimulator();
  const highWindSim = new BoatTrafficSimulator();
  lowWindSim.rebuild(skeleton);
  highWindSim.rebuild(skeleton);
  for (let i = 0; i < 60; i++) {
    lowWindSim.step(0.08, 0.05);
    highWindSim.step(0.08, 0.95);
  }
  const lowSail = lowWindSim.getSailboats()[0]!;
  const highSail = highWindSim.getSailboats()[0]!;
  assert.ok(
    highSail.sailBillow > lowSail.sailBillow + 0.3,
    'stronger wind visibly billows sails more',
  );
  for (const s of highWindSim.getSailboats()) {
    for (const p of skeleton.plinths) {
      for (const c of p.corners) {
        const d = Math.hypot(s.x - c.x, s.z - c.z);
        assert.ok(d >= 2.2, `outer sailboat must stay well clear of island plinths (got ${d.toFixed(2)})`);
      }
    }
  }

  // Determinism check
  assert.ok(Math.abs(simA.getCanalBoats()[0]!.x - simB.getCanalBoats()[0]!.x) < 1e-6);
  assert.ok(Math.abs(simA.getSailboats()[0]!.x - simB.getSailboats()[0]!.x) < 1e-6);
});

// ============================================================================
// 3. Smooth Bird Flight Physics: Distance-Calibrated Duration, Takeoff & Flare Landing
// ============================================================================

function makeTestBird(species: 'sparrow' | 'egret'): BirdFlightMotion {
  return {
    species,
    state: 'flying',
    x: 4.5,
    y: 4.6,
    z: 0.0,
    pitch: 0,
    yaw: 0,
    roll: 0,
    stateTime: 0,
    stateDuration: 5.0,
    phase: 0.5,
    index: 0,
    orbitSpeed: 0.35,
    orbitAngle: 0,
    radiusX: 4.5,
    radiusZ: 4.2,
    baseY: 4.6,
    flapPhase: 0,
    wingSpread: 1,
    legTuck: 1,
    perch: null,
    p0: { x: 4.5, y: 4.6, z: 0 },
    p1: { x: 4.5, y: 4.6, z: 0 },
    p2: { x: 0, y: 2.0, z: 0 },
    p3: { x: 0, y: 1.5, z: 0 },
    startYaw: 0,
    targetYaw: 0.6,
  };
}

test('bird landing has distance-calibrated duration, flare deceleration, pitch-up, leg extension, and late wing fold', () => {
  const bounds: IslandBoundsLike = { centerX: 0, centerZ: 0, radiusXZ: 3.5, maxY: 2.5 };
  const bird = makeTestBird('egret');
  const orbit = computeBirdOrbitPose(bird, bounds, 0.3);
  bird.x = orbit.pos.x;
  bird.y = orbit.pos.y;
  bird.z = orbit.pos.z;

  const perch = {
    key: 'ridge_1',
    pos: { x: 0.2, y: 1.8, z: -0.3 },
    supportY: 1.8,
    heading: 0.8,
    kind: 'egret' as const,
    surface: 'roof_ridge' as const,
  };

  startSmoothBirdLanding(bird, perch, bounds);
  assert.ok(
    bird.stateDuration >= 1.85 && bird.stateDuration <= 3.6,
    `egret landing duration must be calm & distance-calibrated (got ${bird.stateDuration})`,
  );

  const dt = 0.04;
  const speedsEarly: number[] = [];
  const speedsLate: number[] = [];
  let minFlarePitch = 0;
  let wingSpreadMid = 0;
  let legTuckMid = 1;
  let legTuckLate = 1;
  let reached = false;

  let prevX = bird.x;
  let prevY = bird.y;
  let prevZ = bird.z;

  for (let step = 0; step < 120; step++) {
    const progress = bird.stateTime / bird.stateDuration;
    const { sample, reachedEnd } = stepBirdFlight(bird, dt, step * dt, bounds);
    const speed = Math.hypot(sample.x - prevX, sample.y - prevY, sample.z - prevZ) / dt;
    prevX = sample.x;
    prevY = sample.y;
    prevZ = sample.z;

    if (progress > 0.12 && progress < 0.38) speedsEarly.push(speed);
    if (progress > 0.72 && progress < 0.92) speedsLate.push(speed);
    if (progress > 0.55 && progress < 0.88) {
      if (sample.pitch < minFlarePitch) minFlarePitch = sample.pitch;
      wingSpreadMid = Math.max(wingSpreadMid, sample.wingSpread);
      legTuckLate = Math.min(legTuckLate, sample.legTuck);
    }
    if (progress > 0.15 && progress < 0.3) {
      legTuckMid = Math.min(legTuckMid, sample.legTuck);
    }
    if (reachedEnd) {
      reached = true;
      assert.equal(bird.state, 'perched');
      assert.equal(sample.wingSpread, 0, 'wings fold cleanly upon touchdown');
      assert.equal(sample.legTuck, 0, 'legs fully extended upon touchdown');
      break;
    }
  }

  assert.ok(reached, 'bird must complete landing and transition to perched');
  const avgEarly = speedsEarly.reduce((a, b) => a + b, 0) / Math.max(1, speedsEarly.length);
  const avgLate = speedsLate.reduce((a, b) => a + b, 0) / Math.max(1, speedsLate.length);
  assert.ok(
    avgLate < avgEarly * 0.55,
    `bird must clearly decelerate during landing flare (early=${avgEarly.toFixed(2)}, late=${avgLate.toFixed(2)})`,
  );
  assert.ok(
    minFlarePitch < -0.15,
    `bird must pitch nose-up during braking flare (minPitch=${minFlarePitch.toFixed(3)})`,
  );
  assert.ok(wingSpreadMid > 0.95, 'wings remain fully spread during braking flare');
  assert.ok(legTuckLate < legTuckMid, 'legs extend downward before touchdown');
});

test('bird takeoff spreads wings during crouch-hop before smoothly climbing to orbit', () => {
  const bounds: IslandBoundsLike = { centerX: 0, centerZ: 0, radiusXZ: 3.5, maxY: 2.5 };
  const bird = makeTestBird('sparrow');
  bird.state = 'perched';
  bird.x = 0.3;
  bird.y = 1.9;
  bird.z = 0.2;
  bird.wingSpread = 0;
  bird.legTuck = 0;

  startSmoothBirdTakeoff(bird, bounds, false);
  assert.ok(
    bird.stateDuration >= 1.45,
    `calm sparrow takeoff duration should be >= 1.45s (got ${bird.stateDuration})`,
  );

  let sawEarlyWingSpread = false;
  let reachedFlying = false;
  for (let step = 0; step < 120; step++) {
    const progress = bird.stateTime / bird.stateDuration;
    const { sample, reachedEnd } = stepBirdFlight(bird, 0.04, step * 0.04, bounds);
    if (progress >= 0.1 && progress <= 0.22 && sample.wingSpread > 0.75) {
      sawEarlyWingSpread = true;
    }
    if (reachedEnd) {
      reachedFlying = true;
      assert.equal(bird.state, 'flying');
      assert.equal(sample.wingSpread, 1);
      assert.equal(sample.legTuck, 1);
      break;
    }
  }
  assert.ok(sawEarlyWingSpread, 'bird spreads wings during takeoff hop phase');
  assert.ok(reachedFlying, 'bird transitions smoothly back into flying state');
});

// ============================================================================
// 4. Phase 3: Ducks, Alley Cats, Pond/Bridge Koi & Rain Swallows
// ============================================================================

test('JiangnanEcologySimulator manages ducks, alley cats, koi, and rain-only swallows deterministically', () => {
  const { skeleton, bounds } = buildDemoSkeleton();
  const eco = new JiangnanEcologySimulator();
  eco.rebuild(skeleton, bounds);

  assert.ok(eco.getDucks().length >= 3 && eco.getDucks().length <= MAX_DUCKS);
  assert.ok(eco.getAlleyCats().length <= MAX_ALLEY_CATS);
  assert.ok(eco.getKoi().length <= MAX_KOI);
  assert.equal(eco.getSwallows().length, MAX_SWALLOWS);

  // Sunny weather: swallows stay hidden
  for (let i = 0; i < 40; i++) {
    eco.step(0.08, i * 0.08, 0.0, [], []);
  }
  assert.ok(
    eco.getSwallows().every((s) => !s.visible),
    'rain swallows must stay hidden in clear weather',
  );

  // Rainy weather: swallows emerge and skim over water
  for (let i = 0; i < 60; i++) {
    eco.step(0.08, 3.2 + i * 0.08, 0.65, [], []);
  }
  assert.ok(
    eco.getSwallows().every((s) => s.visible),
    'rain swallows must appear when rainIntensity > 0.12',
  );

  // Duck disturbance & foraging ripples
  const duck0 = eco.getDucks()[0]!;
  eco.notifyDisturbance(duck0.x, duck0.z, 2.0);
  assert.ok(duck0.fleeOffset > 0.5, 'nearby disturbance makes duck gently swim outward');

  const ripples = eco.drainRipples();
  assert.ok(ripples.length > 0, 'swimming/foraging ducks emit subtle water ripples');
});

// ============================================================================
// 5. Single-Draw-Call Instanced Living World Covers All 14 Species
// ============================================================================

test('createInstancedLivingWorld packs all 14 species into one single InstancedMesh draw call', () => {
  const world = createInstancedLivingWorld(64);
  const speciesCodes = Object.values(LIVING_SPECIES);
  assert.equal(speciesCodes.length, 14, 'living world should register all 14 species');

  const aSpecies = world.mesh.geometry.getAttribute('aSpecies');
  assert.ok(aSpecies, 'merged geometry has aSpecies attribute');
  const found = new Set<number>();
  for (let i = 0; i < aSpecies.count; i++) {
    found.add(Math.round(aSpecies.getX(i)));
  }
  for (const code of speciesCodes) {
    assert.ok(found.has(code), `species code ${code} must be present in merged geometry`);
  }

  // Verify setting animZ works without throwing
  world.setInstance(
    0,
    LIVING_SPECIES.DOOR_LEAF,
    new THREE.Vector3(1, 0.3, 2),
    new THREE.Euler(0, 0.5, 0),
    1,
    1.2,
    1,
    new THREE.Color('#ffffff'),
    0.9,
  );
  world.setInstance(
    1,
    LIVING_SPECIES.LANTERN_WALKER,
    new THREE.Vector3(0, 0.3, 0),
    new THREE.Euler(0, 0, 0),
    1,
    1.5,
    1,
    new THREE.Color('#ffffff'),
    0.85,
  );
  world.commit();
  world.dispose();
});
