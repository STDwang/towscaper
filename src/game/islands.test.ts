import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSkeleton } from '../skeleton/evaluate';
import { createV2DemoIsland, createV2Grid, createV2RandomIsland } from './islands';

test('createV2Grid: 生成 6 环大网格（>= 300 格且邻接对称）', () => {
  const grid = createV2Grid(202605);
  assert.ok(grid.quads.length >= 300, `expected >= 300 quads for 6 rings, got ${grid.quads.length}`);

  for (const q of grid.quads) {
    assert.ok(q.area > 0.2);
    for (let ei = 0; ei < 4; ei++) {
      const e = q.edges[ei];
      if (e.neighborId !== null) {
        const nbr = grid.quads[e.neighborId];
        assert.equal(nbr.edges[e.neighborEdgeIdx].neighborId, q.id);
      }
    }
  }
});

test('createV2DemoIsland: 同时包含 C04 长屋、C05 马头墙、C10 石拱廊桥、C12 4 层阁、C14 沿河街屋与全部关键挂点', () => {
  const grid = createV2Grid(202605);
  const voxels = createV2DemoIsland(grid);
  const sk = evaluateSkeleton(grid, voxels, 20261206, 1);

  // 1. C04 + C14：至少有一栋 6 格 2 层连片长屋（12 格体素、6 格屋面、双坡屋脊与两端山墙）
  const longHouseMass = sk.masses.find((m) => m.cells.length >= 12);
  assert.ok(longHouseMass, 'expected at least one 6-cell 2-story riverside longhouse mass');
  const longHouseRoof = sk.roofs.find(
    (r) => r.massId === longHouseMass.id && r.kind === 'gable' && r.cellIds.length >= 6,
  );
  assert.ok(longHouseRoof && longHouseRoof.ridge !== null);

  // 沿河街屋 1 层应同时具备临街外墙（R6）与临水外墙
  const streetWalls = sk.walls.filter(
    (w) => w.massId === longHouseMass.id && w.level === 1 && w.facing === 'street',
  );
  assert.ok(streetWalls.length >= 4, `expected >= 4 street-facing walls, got ${streetWalls.length}`);

  // 2. C05：分户墙且两侧屋面同高触发马头墙（horseHeadTop = true）
  const horseHeadWalls = sk.walls.filter((w) => w.kind === 'party' && w.horseHeadTop === true);
  assert.ok(horseHeadWalls.length >= 1, 'expected at least 1 horseHeadTop party wall');

  // 3. C10：跨水石拱廊桥（arch_bridge）
  const archBridges = sk.supports.filter((s) => s.kind === 'arch_bridge');
  assert.ok(archBridges.length >= 1, 'expected at least 1 arch_bridge support');

  // 4. C12：独立单格 4 层高阁（tower + 顶层攒尖 spire）
  const towers = sk.features.filter((f) => f.kind === 'tower');
  assert.ok(towers.length >= 1, 'expected at least 1 tower feature');
  const towerSpire = sk.roofs.find(
    (r) => r.massId === towers[0].massId && r.kind === 'spire' && r.ridge === null,
  );
  assert.ok(towerSpire, 'expected tower to have spire roof');

  // 5. 关键挂点：chimney（R19）、tree_spot、boat_spot、eave_corner、rain_chain 全部产出
  assert.ok(sk.anchors.some((a) => a.kind === 'chimney'), 'expected chimney anchor');
  assert.ok(sk.anchors.some((a) => a.kind === 'tree_spot'), 'expected tree_spot anchor');
  assert.ok(sk.anchors.some((a) => a.kind === 'boat_spot'), 'expected boat_spot anchor');
  assert.ok(sk.anchors.some((a) => a.kind === 'eave_corner'), 'expected eave_corner anchor');
  assert.ok(sk.anchors.some((a) => a.kind === 'rain_chain'), 'expected rain_chain anchor');

  // 留有充足开阔水面供选址与乌篷船
  assert.ok(sk.openWater.length > grid.quads.length * 0.7);
});

test('createV2RandomIsland: 10 个不同种子确定性生成并稳定通过骨架求值', () => {
  const grid = createV2Grid(202605);

  for (let i = 0; i < 10; i++) {
    const seed = 1001 + i * 7919;
    const v1 = createV2RandomIsland(grid, seed);
    const v2 = createV2RandomIsland(grid, seed);
    assert.equal(v1.size, v2.size);
    assert.ok(v1.size >= 25, `seed=${seed} generated too few voxels: ${v1.size}`);

    const sk1 = evaluateSkeleton(grid, v1, seed, 1);
    const sk2 = evaluateSkeleton(grid, v2, seed, 1);
    assert.deepStrictEqual(sk1, sk2);

    assert.ok(sk1.plinths.length >= 10);
    assert.ok(sk1.masses.length >= 1);
    assert.ok(sk1.walls.length >= 4);
    assert.ok(sk1.roofs.length >= 1);
    assert.ok(sk1.anchors.some((a) => a.kind === 'tree_spot'));
    assert.ok(sk1.anchors.some((a) => a.kind === 'boat_spot'));
  }
});
