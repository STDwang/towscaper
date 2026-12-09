import test from 'node:test';
import assert from 'node:assert/strict';
import { createV2DemoIsland, createV2Grid, createV2RandomIsland } from '../game/islands';
import { evaluateSkeleton } from './evaluate';
import { evaluateLifeProps } from './props';
import {
  MAX_LIVING_INSTANCES,
  WILDLIFE_CAPS,
  WILDLIFE_SPECS,
  evaluateWildlifePlan,
  sampleBoatRoute,
  sampleWalkerPath,
} from './wildlife';
import type { Plinth } from './types';

function distToPlinth2D(px: number, pz: number, plinth: Plinth): number {
  const cs = plinth.corners;
  let minD = Infinity;
  for (let i = 0; i < cs.length; i++) {
    const a = cs[i];
    const b = cs[(i + 1) % cs.length];
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const lenSq = abx * abx + abz * abz;
    const t = lenSq < 1e-8 ? 0 : Math.max(0, Math.min(1, ((px - a.x) * abx + (pz - a.z) * abz) / lenSq));
    const d = Math.hypot(px - (a.x + abx * t), pz - (a.z + abz * t));
    if (d < minD) minD = d;
  }
  return minD;
}

test('[S3] evaluateWildlifePlan is 100% deterministic and respects WILDLIFE_CAPS across demo + 10 random islands', () => {
  assert.equal(
    MAX_LIVING_INSTANCES,
    WILDLIFE_CAPS.sparrows +
      WILDLIFE_CAPS.egrets +
      WILDLIFE_CAPS.roofCats +
      WILDLIFE_CAPS.driftingBoats +
      WILDLIFE_CAPS.umbrellaWalkers,
  );
  assert.equal(Object.keys(WILDLIFE_SPECS).length, 5);

  const seeds = [20261206, 20261209, 20260417, 1001, 2002, 3003, 4004, 5005, 6006, 7007];
  const gridDemo = createV2Grid(20261206);
  const demoVoxels = createV2DemoIsland(gridDemo);
  const demoSkel = evaluateSkeleton(gridDemo, demoVoxels, 20261206, 1);
  const demoProps = evaluateLifeProps(demoSkel, 20261206);
  const demoA = evaluateWildlifePlan(demoSkel, demoProps, 20261206);
  const demoB = evaluateWildlifePlan(demoSkel, demoProps, 20261206);
  assert.deepEqual(demoA, demoB, 'demo wildlife plan must be strictly deterministic');

  // demo 岛须完整覆盖 5 类生灵挂点与路线
  assert.ok(demoA.sparrowPerches.length >= 4, `demo expected >=4 sparrow perches, got ${demoA.sparrowPerches.length}`);
  assert.ok(demoA.egretPerches.length >= 2, `demo expected >=2 egret perches, got ${demoA.egretPerches.length}`);
  assert.ok(demoA.roofCats.length >= 1 && demoA.roofCats.length <= WILDLIFE_CAPS.roofCats);
  assert.ok(demoA.driftingBoats.length >= 1 && demoA.driftingBoats.length <= WILDLIFE_CAPS.driftingBoats);
  assert.ok(demoA.umbrellaWalkers.length >= 1 && demoA.umbrellaWalkers.length <= WILDLIFE_CAPS.umbrellaWalkers);

  for (const seed of seeds) {
    const grid = createV2Grid(seed);
    const voxels = createV2RandomIsland(grid, seed);
    const skel = evaluateSkeleton(grid, voxels, seed, 1);
    const props = evaluateLifeProps(skel, seed);
    const planA = evaluateWildlifePlan(skel, props, seed);
    const planB = evaluateWildlifePlan(skel, props, seed);
    assert.deepEqual(planA, planB, `seed ${seed}: wildlife plan must be deterministic`);

    assert.ok(planA.roofCats.length <= WILDLIFE_CAPS.roofCats, `seed ${seed}: roofCats exceeded cap`);
    assert.ok(planA.driftingBoats.length <= WILDLIFE_CAPS.driftingBoats, `seed ${seed}: driftingBoats exceeded cap`);
    assert.ok(planA.umbrellaWalkers.length <= WILDLIFE_CAPS.umbrellaWalkers, `seed ${seed}: umbrellaWalkers exceeded cap`);
  }
});

test('[S3] zero-floating and zero-clipping invariants for perches, roof cats, drifting boats, and umbrella walkers', () => {
  const seeds = [20261206, 20261209, 20260417, 8888, 9999];
  for (const seed of seeds) {
    const grid = createV2Grid(seed);
    const voxels = seed === 20261206 ? createV2DemoIsland(grid) : createV2RandomIsland(grid, seed);
    const skel = evaluateSkeleton(grid, voxels, seed, 1);
    const props = evaluateLifeProps(skel, seed);
    const plan = evaluateWildlifePlan(skel, props, seed);

    const chimneys = skel.anchors.filter((a) => a.kind === 'chimney');
    const mooredBoats = props.filter((p) => p.kind === 'boat');
    const occupiedQuads = new Set<number>();
    for (const m of skel.masses) {
      for (const c of m.cells) {
        if (c.y === 1) occupiedQuads.add(c.quadId);
      }
    }

    // 1) 全部麻雀与白鹭停歇点不悬空
    for (const p of [...plan.sparrowPerches, ...plan.egretPerches]) {
      assert.ok(
        Math.abs(p.pos.y - p.supportY) <= 0.025,
        `seed ${seed}: perch ${p.key} floating (pos.y=${p.pos.y}, supportY=${p.supportY})`,
      );
    }

    // 2) 全部屋顶猫紧贴屋脊且避开烟囱 >= 0.55
    for (const cat of plan.roofCats) {
      assert.ok(
        Math.abs(cat.pos.y - cat.supportY) <= 0.025,
        `seed ${seed}: roof cat ${cat.id} floating`,
      );
      for (const ch of chimneys) {
        const d = Math.hypot(ch.pos.x - cat.pos.x, ch.pos.z - cat.pos.z);
        assert.ok(d >= 0.54, `seed ${seed}: roof cat ${cat.id} too close to chimney (dist=${d.toFixed(3)})`);
      }
    }

    // 3) 全部慢漂乌篷船全程贴水面 (y === 0) 且距所有台基与停泊船 >= 1.15（绝不撞岛穿模）
    for (const route of plan.driftingBoats) {
      assert.ok(route.waypoints.length >= 16);
      assert.ok(route.minClearance >= 1.15, `seed ${seed}: boat ${route.id} clearance ${route.minClearance} < 1.15`);
      for (let s = 0; s < 32; s++) {
        const t = (s / 32) * route.periodSeconds;
        const pose = sampleBoatRoute(route, t);
        assert.equal(pose.pos.y, 0, `seed ${seed}: drifting boat y must be 0`);
        for (const plinth of skel.plinths) {
          const d = distToPlinth2D(pose.pos.x, pose.pos.z, plinth);
          assert.ok(
            d >= 1.1,
            `seed ${seed}: drifting boat ${route.id} clipped plinth ${plinth.quadId} at t=${t.toFixed(1)} (dist=${d.toFixed(3)})`,
          );
        }
        for (const mb of mooredBoats) {
          const d = Math.hypot(pose.pos.x - mb.pos.x, pose.pos.z - mb.pos.z);
          assert.ok(
            d >= 1.05,
            `seed ${seed}: drifting boat ${route.id} collided with moored boat (dist=${d.toFixed(3)})`,
          );
        }
      }
    }

    // 4) 全部撑伞行人仅在空台基上往返且 y 严格贴台基顶面（绝不穿墙/浮空）
    for (const walker of plan.umbrellaWalkers) {
      assert.ok(walker.points.length >= 2);
      for (const qId of walker.quadIds) {
        assert.ok(!occupiedQuads.has(qId), `seed ${seed}: walker ${walker.id} entered occupied building quad ${qId}`);
      }
      for (let s = 0; s < 24; s++) {
        const pose = sampleWalkerPath(walker, s * 1.15);
        assert.ok(
          Math.abs(pose.pos.y - walker.supportY) <= 0.025,
          `seed ${seed}: walker ${walker.id} floating at sample ${s}`,
        );
      }
    }
  }
});

test('[S3] empty island emits zero wildlife spots and zero routes', () => {
  const grid = createV2Grid(20261206);
  const skel = evaluateSkeleton(grid, new Map(), 20261206, 1);
  const props = evaluateLifeProps(skel, 20261206);
  const plan = evaluateWildlifePlan(skel, props, 20261206);
  assert.equal(plan.sparrowPerches.length, 0);
  assert.equal(plan.egretPerches.length, 0);
  assert.equal(plan.roofCats.length, 0);
  assert.equal(plan.driftingBoats.length, 0);
  assert.equal(plan.umbrellaWalkers.length, 0);
});
