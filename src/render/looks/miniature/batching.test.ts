import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createV2DemoIsland, createV2Grid, createV2RandomIsland } from '../../../game/islands';
import { evaluateSkeleton } from '../../../skeleton/evaluate';
import { createSeededRandom } from '../../random';
import { createMistBanks, createRainSystem } from '../../env/weatherFx';
import { LIVING_SPECIES, createInstancedLivingWorld } from '../../dressing/livingWorld';
import { MAX_LIVING_INSTANCES } from '../../../skeleton/wildlife';
import { buildMiniatureLook } from './buildMiniatureSkeleton';
import { createInstancedSparrowFlock } from './quadBuilders';

function collectMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) meshes.push(obj);
  });
  return meshes;
}

function countTriangles(meshes: THREE.Mesh[]): number {
  let total = 0;
  for (const m of meshes) {
    const idx = m.geometry.getIndex();
    const pos = m.geometry.getAttribute('position');
    if (idx) {
      total += idx.count / 3;
    } else if (pos) {
      total += pos.count / 3;
    }
  }
  return total;
}

test('[S0-OPT] batched buildMiniatureLook emits <=3 world meshes + 1 reflectionMesh preserving geometry', () => {
  const grid = createV2Grid(20261206);
  const samples = [
    { name: 'demo', voxels: createV2DemoIsland(grid), seed: 20261206 },
    { name: 'random_20261206', voxels: createV2RandomIsland(grid, 20261206), seed: 20261206 },
    { name: 'random_20261209', voxels: createV2RandomIsland(grid, 20261209), seed: 20261209 },
  ];

  for (const sample of samples) {
    const skeleton = evaluateSkeleton(grid, sample.voxels, sample.seed, 1);
    const unbatched = buildMiniatureLook(skeleton, grid, undefined, sample.seed);
    const batched = buildMiniatureLook(skeleton, grid, undefined, sample.seed, { batched: true });

    const unbatchedMeshes = collectMeshes(unbatched.group);
    const batchedMeshes = collectMeshes(batched.group);

    assert.ok(
      unbatchedMeshes.length <= 5,
      `${sample.name}: unbatched should emit <=5 semantic meshes, got ${unbatchedMeshes.length}`,
    );
    assert.ok(
      batchedMeshes.length >= 1 && batchedMeshes.length <= 3,
      `${sample.name}: batched should emit 1..3 meshes, got ${batchedMeshes.length}`,
    );

    const allowedBatchedNames = new Set([
      'miniature-opaque-front',
      'miniature-opaque-double',
      'miniature-shore',
    ]);
    for (const m of batchedMeshes) {
      assert.ok(allowedBatchedNames.has(m.name), `${sample.name}: unexpected batched mesh ${m.name}`);
      const matInfo = m.geometry.getAttribute('aMatInfo');
      const pos = m.geometry.getAttribute('position');
      assert.ok(matInfo && pos && matInfo.count === pos.count, `${sample.name}: ${m.name} missing aMatInfo`);
      assert.equal(matInfo.itemSize, 2);
    }

    // Triangle counts between batched and unbatched world meshes must match identically.
    assert.equal(
      countTriangles(batchedMeshes),
      countTriangles(unbatchedMeshes),
      `${sample.name}: batched triangle count drifted from unbatched`,
    );

    // Single merged reflection mesh matches opaque world geometry triangles.
    assert.ok(batched.reflectionMesh instanceof THREE.Mesh, `${sample.name}: missing reflectionMesh`);
    assert.equal(batched.reflectionMesh.name, 'miniature-reflection');
    const opaqueBatched = batchedMeshes.filter((m) => m.name !== 'miniature-shore');
    assert.equal(
      countTriangles([batched.reflectionMesh]),
      countTriangles(opaqueBatched),
      `${sample.name}: reflectionMesh triangle count should equal opaque architecture`,
    );

    // Full-frame Draw Call budget check:
    // 1 sky + 1 water + 1 reflection + batchedMeshes.length + 2 rain + 1 mist + 1 sparrows + 1 smoke
    const worstCaseDrawCalls = 1 + 1 + 1 + batchedMeshes.length + 2 + 1 + 1 + 1;
    assert.ok(
      worstCaseDrawCalls <= 12,
      `${sample.name}: worst-case full-frame Draw Calls ${worstCaseDrawCalls} exceeds gate <= 12`,
    );

    unbatched.dispose();
    batched.dispose();
  }
});

test('[S0-OPT] instanced sparrow flock batches all articulated parts into 1 InstancedMesh', () => {
  const flock = createInstancedSparrowFlock(4);
  assert.ok(flock.mesh instanceof THREE.InstancedMesh);
  assert.equal(flock.mesh.count, 4);
  assert.equal(flock.mesh.name, 'sparrow-flock-instanced');

  const wingSide = flock.mesh.geometry.getAttribute('aWingSide');
  const flap = flock.mesh.geometry.getAttribute('aFlap');
  assert.ok(wingSide && wingSide.count > 0);
  assert.ok(flap && flap.count === 4);

  let hasLeft = false;
  let hasBody = false;
  let hasRight = false;
  for (let i = 0; i < wingSide.count; i++) {
    const v = wingSide.getX(i);
    if (v < -0.5) hasLeft = true;
    else if (v > 0.5) hasRight = true;
    else hasBody = true;
  }
  assert.ok(hasLeft && hasBody && hasRight, 'sparrow geometry must tag left/body/right wing vertices');

  flock.setBird(2, new THREE.Vector3(1, 2, 3), new THREE.Euler(0, 0.5, 0), 1.1, 0.42);
  flock.setNightFactor(0.3);
  flock.commit();
  assert.ok(Math.abs(flap.getX(2) - 0.42) < 1e-5);

  flock.dispose();
});

test('[S0-OPT] instanced mist banks batch all 18 billboards into 1 InstancedMesh in headless Node', () => {
  const mist = createMistBanks(createSeededRandom(20261209));
  const meshes = collectMeshes(mist.group);
  assert.equal(meshes.length, 1, 'mist banks must render in a single InstancedMesh');
  assert.ok(meshes[0] instanceof THREE.InstancedMesh);
  assert.equal((meshes[0] as THREE.InstancedMesh).count, 18);

  mist.update(1 / 60, {
    fog: 0.55,
    rain: 0.4,
    windDir: new THREE.Vector2(1, 0),
    wind: 0.35,
    center: new THREE.Vector3(0, 0, 0),
    radius: 6,
    color: new THREE.Color('#D8E2E0'),
  });
  assert.equal(mist.group.visible, true);

  mist.update(1 / 60, {
    fog: 0,
    rain: 0,
    windDir: new THREE.Vector2(1, 0),
    wind: 0,
    center: new THREE.Vector3(0, 0, 0),
    radius: 6,
    color: new THREE.Color('#D8E2E0'),
  });
  assert.equal(mist.group.visible, false);

  mist.dispose();
});

test('[S1] C1 window glow thresholds, eave lanterns, and river lanterns stay inside batched geometry (0 extra Draw Calls)', () => {
  const grid = createV2Grid(20261206);
  const voxels = createV2DemoIsland(grid);
  const skeleton = evaluateSkeleton(grid, voxels, 20261206, 1);
  const batched = buildMiniatureLook(skeleton, grid, undefined, 20261206, { batched: true });

  const meshes = collectMeshes(batched.group);
  assert.ok(meshes.length <= 3, `expected <=3 world meshes, got ${meshes.length}`);

  const windowThresholds = new Set<number>();
  let eaveLanternVerts = 0;
  let riverLanternVerts = 0;

  for (const m of meshes) {
    const emission = m.geometry.getAttribute('aEmission');
    assert.ok(emission, `${m.name} missing aEmission attribute`);
    for (let i = 0; i < emission.count; i++) {
      const e = emission.getX(i);
      if (e >= 0.44 && e <= 0.84) {
        windowThresholds.add(Math.round(e * 100));
      } else if (e >= 0.87 && e <= 0.93) {
        eaveLanternVerts++;
      } else if (e >= 0.94 && e <= 0.99) {
        riverLanternVerts++;
      }
    }
  }

  assert.ok(
    windowThresholds.size >= 4,
    `expected progressive dusk window thresholds across multiple windows, got ${windowThresholds.size} unique buckets`,
  );
  assert.ok(eaveLanternVerts > 0, 'expected eave lantern geometry encoded with aEmission ~0.90');
  assert.ok(riverLanternVerts > 0, 'expected river lantern geometry encoded with aEmission ~0.96');

  // Verify every emissive window triangle in miniature-opaque-front has outward CCW winding (matches vertex normal)
  const frontMesh = meshes.find((m) => m.name === 'miniature-opaque-front');
  assert.ok(frontMesh, 'expected miniature-opaque-front mesh');
  const pos = frontMesh.geometry.getAttribute('position');
  const norm = frontMesh.geometry.getAttribute('normal');
  const emis = frontMesh.geometry.getAttribute('aEmission');
  const idx = frontMesh.geometry.getIndex();
  assert.ok(pos && norm && emis && idx);
  let checkedWindowTris = 0;
  for (let i = 0; i < idx.count; i += 3) {
    const ia = idx.getX(i);
    const ib = idx.getX(i + 1);
    const ic = idx.getX(i + 2);
    const e = emis.getX(ia);
    if (e < 0.44 || e > 0.84) continue;
    const abx = pos.getX(ib) - pos.getX(ia);
    const aby = pos.getY(ib) - pos.getY(ia);
    const abz = pos.getZ(ib) - pos.getZ(ia);
    const acx = pos.getX(ic) - pos.getX(ia);
    const acy = pos.getY(ic) - pos.getY(ia);
    const acz = pos.getZ(ic) - pos.getZ(ia);
    const gx = aby * acz - abz * acy;
    const gy = abz * acx - abx * acz;
    const gz = abx * acy - aby * acx;
    const dot = gx * norm.getX(ia) + gy * norm.getY(ia) + gz * norm.getZ(ia);
    assert.ok(dot > 0, `emissive window triangle ${i / 3} has inverted winding (dot=${dot})`);
    checkedWindowTris++;
  }
  assert.ok(checkedWindowTris >= 8, `expected >=8 emissive window triangles, got ${checkedWindowTris}`);

  batched.dispose();
});

test('[S2] wind-sway laundry (aBirth.y === 3) and S2 life props stay inside <=3 batched meshes (0 extra Draw Calls)', () => {
  const grid = createV2Grid(20261206);
  const voxels = createV2DemoIsland(grid);
  const skeleton = evaluateSkeleton(grid, voxels, 20261206, 1);
  const batched = buildMiniatureLook(skeleton, grid, undefined, 20261206, { batched: true });

  const meshes = collectMeshes(batched.group);
  assert.ok(meshes.length <= 3, `expected <=3 world meshes, got ${meshes.length}`);

  let windSwayVerts = 0;
  for (const m of meshes) {
    const birth = m.geometry.getAttribute('aBirth');
    const anchor = m.geometry.getAttribute('aAnchor');
    const pos = m.geometry.getAttribute('position');
    assert.ok(birth && anchor && pos);
    for (let i = 0; i < birth.count; i++) {
      if (birth.getY(i) > 2.5) {
        windSwayVerts++;
        // Hanging cloth vertices must hang at or below their bamboo pole anchor height
        assert.ok(
          anchor.getY(i) >= pos.getY(i) - 0.02,
          `wind-sway cloth vertex ${i} above pole anchor (anchorY=${anchor.getY(i)}, posY=${pos.getY(i)})`,
        );
      }
    }
  }

  assert.ok(windSwayVerts >= 24, `expected >=24 wind-sway laundry vertices encoded with mode 3, got ${windSwayVerts}`);
  batched.dispose();
});

test('[S3] createInstancedLivingWorld merges all 5 creature species into 1 single InstancedMesh (0 extra Draw Calls)', () => {
  const living = createInstancedLivingWorld(MAX_LIVING_INSTANCES);
  assert.ok(living.mesh instanceof THREE.InstancedMesh);
  assert.equal(living.mesh.name, 'living-world-instanced');
  assert.equal(living.mesh.count, MAX_LIVING_INSTANCES);

  const speciesAttr = living.mesh.geometry.getAttribute('aSpecies');
  const partAttr = living.mesh.geometry.getAttribute('aPart');
  const instSpeciesAttr = living.mesh.geometry.getAttribute('aInstanceSpecies');
  assert.ok(speciesAttr && partAttr && instSpeciesAttr);
  assert.equal(instSpeciesAttr.count, MAX_LIVING_INSTANCES);

  const seenSpecies = new Set<number>();
  for (let i = 0; i < speciesAttr.count; i++) {
    seenSpecies.add(Math.round(speciesAttr.getX(i)));
  }
  for (const code of Object.values(LIVING_SPECIES)) {
    assert.ok(seenSpecies.has(code), `living world geometry missing species code ${code}`);
  }

  living.setInstance(0, LIVING_SPECIES.SPARROW, new THREE.Vector3(1, 2, 3), new THREE.Euler(0, 0.2, 0), 1.2, 0.3, 1);
  living.setInstance(4, LIVING_SPECIES.EGRET, new THREE.Vector3(2, 0.4, 1), new THREE.Euler(0, 1.1, 0), 1.0, 1.1, 0);
  living.setInstance(7, LIVING_SPECIES.ROOF_CAT, new THREE.Vector3(0, 2.2, 0), new THREE.Euler(0, 0.5, 0), 1.0, 0.4, 0.8);
  living.setInstance(9, LIVING_SPECIES.DRIFTING_BOAT, new THREE.Vector3(5, 0, 2), new THREE.Euler(0, 0.9, 0), 1.0, 1.2, 0);
  living.setInstance(11, LIVING_SPECIES.UMBRELLA_WALKER, new THREE.Vector3(-2, 0.25, 1), new THREE.Euler(0, 0, 0), 1.0, 2.1, 1);
  living.hideInstance(12);
  living.setAtmosphere(0.4, new THREE.Vector3(0.5, 0.7, 0.4), new THREE.Color('#FFF4DD'));
  living.commit();

  assert.equal(instSpeciesAttr.getX(0), LIVING_SPECIES.SPARROW);
  assert.equal(instSpeciesAttr.getX(4), LIVING_SPECIES.EGRET);
  assert.equal(instSpeciesAttr.getX(7), LIVING_SPECIES.ROOF_CAT);
  assert.equal(instSpeciesAttr.getX(9), LIVING_SPECIES.DRIFTING_BOAT);
  assert.equal(instSpeciesAttr.getX(11), LIVING_SPECIES.UMBRELLA_WALKER);
  assert.equal(instSpeciesAttr.getX(12), -1);

  living.dispose();
});

test('[S4] createRainSystem unifies drizzle, eaves drips, plum petals, willow catkins, and drip beads into 2 objects (0 extra Draw Calls)', () => {
  const rain = createRainSystem(createSeededRandom(20261209));
  assert.ok(rain.lines instanceof THREE.LineSegments);
  assert.ok(rain.splashes instanceof THREE.Points);
  assert.equal(rain.lines.name, 'weather-rain-and-eave-drips');
  assert.equal(rain.splashes.name, 'weather-particles-unified');

  const kindAttr = rain.splashes.geometry.getAttribute('aKind');
  assert.ok(kindAttr && kindAttr.count > 0, 'unified particles must encode aKind attribute');
  const kinds = new Set<number>();
  for (let i = 0; i < kindAttr.count; i++) {
    kinds.add(Math.round(kindAttr.getX(i)));
  }
  assert.deepEqual([...kinds].sort(), [0, 1, 2, 3], 'expected 4 particle kinds: splash(0), petal(1), catkin(2), dripBead(3)');

  // Wire real eave & flora anchors and step through both sunny breeze and drizzle states
  rain.setEaveDripAnchors([
    { x: 1.2, y: 2.1, z: -0.6, targetY: 0 },
    { x: -1.5, y: 1.8, z: 0.8, targetY: 0.25 },
  ]);
  rain.setFloraAnchors([{ x: 0.4, y: 1.1, z: 0.3 }]);

  // Clear day: hide lines, keep particles visible for falling plum petals & willow catkins
  rain.setVisible(false, true);
  assert.equal(rain.lines.visible, false);
  assert.equal(rain.splashes.visible, true);
  const dryHits = rain.update(0.1, {
    intensity: 0,
    eaveDripIntensity: 0,
    plumPetalDensity: 0.65,
    willowCatkinDensity: 0.55,
    petalsEnabled: true,
    nightFactor: 0,
    windDir: new THREE.Vector2(1, 0.2),
    wind: 0.3,
    focus: new THREE.Vector3(0, 0, 0),
    spread: 14,
    color: new THREE.Color('#E8DEC8'),
  });
  assert.equal(dryHits, 0, 'dry day should emit zero rain water hits');

  // Drizzle day: both lines (rain + eave drips) and particles active
  rain.setVisible(true, true);
  let totalHits = 0;
  for (let step = 0; step < 30; step++) {
    totalHits += rain.update(0.1, {
      intensity: 0.5,
      eaveDripIntensity: 0.7,
      plumPetalDensity: 0.45,
      willowCatkinDensity: 0.15,
      petalsEnabled: true,
      nightFactor: 0.2,
      windDir: new THREE.Vector2(0.8, 0.6),
      wind: 0.4,
      focus: new THREE.Vector3(0, 0, 0),
      spread: 14,
      color: new THREE.Color('#CFDCE0'),
    });
  }
  assert.ok(totalHits > 0, `expected water hits during drizzle simulation, got ${totalHits}`);
  rain.dispose();
});




