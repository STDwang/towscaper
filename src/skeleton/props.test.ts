import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createV2DemoIsland, createV2Grid, createV2RandomIsland, V2_DEFAULT_SEED } from '../game/islands';
import type { VoxelData } from '../game/types';
import { buildMiniatureLook } from '../render/looks/miniature/buildMiniatureSkeleton';
import { evaluateSkeleton } from './evaluate';
import { getGalleryFixtureById } from './galleryFixtures';
import { evaluateLifeProps, LIFE_PROP_SPECS, type LifePropKind } from './props';

test('[B8] 生活细节确定性：演示岛与 10 座随机岛两次求值结果完全一致', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const demoSkel = evaluateSkeleton(grid, demo, V2_DEFAULT_SEED, 1);

  const a = evaluateLifeProps(demoSkel, V2_DEFAULT_SEED);
  const b = evaluateLifeProps(demoSkel, V2_DEFAULT_SEED);
  assert.deepEqual(a, b, '演示岛生活细节应严格确定');
  assert.ok(a.length >= 2, `演示岛应生成生活细节，当前=${a.length}`);

  for (let i = 0; i < 10; i++) {
    const seed = V2_DEFAULT_SEED + 101 + i * 17;
    const rGrid = createV2Grid(seed);
    const voxels = createV2RandomIsland(rGrid, seed);
    const skel = evaluateSkeleton(rGrid, voxels, seed, 1);
    const p1 = evaluateLifeProps(skel, seed);
    const p2 = evaluateLifeProps(skel, seed);
    assert.deepEqual(p1, p2, `随机岛 seed=${seed} 生活细节应严格确定`);
  }
});

test('[B8] 小物不悬空、天井院必有一棵树', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const demoSkel = evaluateSkeleton(grid, demo, V2_DEFAULT_SEED, 1);
  const demoProps = evaluateLifeProps(demoSkel, V2_DEFAULT_SEED);

  for (const p of demoProps) {
    assert.ok(
      Math.abs(p.pos.y - p.supportY) <= 0.025,
      `小物 ${p.kind} 悬空：pos.y=${p.pos.y}, supportY=${p.supportY}`,
    );
    if (p.kind === 'boat' || p.kind === 'river_lantern') {
      assert.equal(p.pos.y, 0, `${p.kind} 应贴于 y=0 水面`);
    }
  }

  // C13 中间格 (2,2) 铺上第 0 层台基形成 R18 天井院 -> 必有一棵小树
  const c13 = getGalleryFixtureById('C13');
  assert.ok(c13, 'C13 图鉴夹具应存在');
  const yardVoxels = new Map(c13.voxels);
  const centerQuadId = 2 * 5 + 2;
  yardVoxels.set(`${centerQuadId},0`, { quadId: centerQuadId, y: 0, palette: 'fen', placedAt: 0 });
  const c13Skel = evaluateSkeleton(c13.grid, yardVoxels, V2_DEFAULT_SEED, 1);
  const c13Props = evaluateLifeProps(c13Skel, V2_DEFAULT_SEED);
  const trees = c13Props.filter((p) => p.kind === 'courtyard_tree');
  assert.ok(trees.length >= 1, 'R18 天井院必须至少生成一棵小树');
  for (const p of c13Props) {
    assert.ok(Math.abs(p.pos.y - p.supportY) <= 0.025);
  }
});

test('[S2] 全 12 类生活自生小物严格遵守数量上限、不悬空、河灯避船与空岛归零', () => {
  const seeds = [20261206, 20261209, 20260417, 20260501, 20260711];
  const observedKinds = new Set<LifePropKind>();
  let observedWindowPole = 0;
  let observedTerraceOrStreetRack = 0;

  for (const seed of seeds) {
    const grid = createV2Grid(seed);
    const islands = [
      { name: `demo_${seed}`, voxels: createV2DemoIsland(grid) },
      { name: `rand_${seed}`, voxels: createV2RandomIsland(grid, seed) },
    ];

    for (const sample of islands) {
      const skel = evaluateSkeleton(grid, sample.voxels, seed, 1);
      const props = evaluateLifeProps(skel, seed);

      const counts = new Map<LifePropKind, number>();
      const boats = props.filter((p) => p.kind === 'boat');

      for (const p of props) {
        observedKinds.add(p.kind);
        counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
        assert.ok(
          Math.abs(p.pos.y - p.supportY) <= 0.025,
          `${sample.name}: ${p.kind} 悬空 (pos.y=${p.pos.y}, supportY=${p.supportY})`,
        );
        if (p.kind === 'drying_rack') {
          if (p.placement === 'window_pole') observedWindowPole++;
          else observedTerraceOrStreetRack++;
        }
        if (p.kind === 'river_lantern') {
          assert.equal(p.pos.y, 0);
          assert.equal(p.supportY, 0);
          for (const b of boats) {
            const d = Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z);
            assert.ok(d >= 0.84, `${sample.name}: 荷花河灯与乌篷船重叠 (dist=${d})`);
          }
        }
        if (p.kind === 'lotus_cluster') {
          assert.equal(p.pos.y, 0);
          assert.equal(p.supportY, 0);
          for (const b of boats) {
            const d = Math.hypot(b.pos.x - p.pos.x, b.pos.z - p.pos.z);
            assert.ok(d >= 0.77, `${sample.name}: 荷叶荷花与乌篷船重叠 (dist=${d})`);
          }
        }
      }

      for (const [kind, count] of counts.entries()) {
        const cap = LIFE_PROP_SPECS[kind].maxCount;
        assert.ok(count <= cap, `${sample.name}: ${kind} 数量 ${count} 超过封顶 ${cap}`);
      }
    }
  }

  // 验证 S2 及自生植被层核心元素全部能在真实岛屿上自然长出
  for (const required of [
    'potted_plum',
    'bamboo_chair',
    'water_jar',
    'drying_rack',
    'eave_lantern',
    'river_lantern',
    'courtyard_tree',
    'weeping_willow',
    'lotus_cluster',
    'grass_tuft',
    'boat',
  ] as LifePropKind[]) {
    assert.ok(observedKinds.has(required), `S2 生活小物 ${required} 未在样本岛屿上触发生成`);
  }
  assert.ok(observedWindowPole >= 1, 'S2 应出现巷子窗外挑竿晾衣（window_pole）');
  assert.ok(observedTerraceOrStreetRack >= 1, 'S2 应出现露台或街边晾衣架');

  // 空岛不应出现任何河灯或生活小物
  const emptyGrid = createV2Grid(V2_DEFAULT_SEED);
  const emptySkel = evaluateSkeleton(emptyGrid, new Map(), V2_DEFAULT_SEED, 1);
  assert.equal(evaluateLifeProps(emptySkel, V2_DEFAULT_SEED).length, 0);
});

test('[S2] 随手搭 10 块验证：十格小聚落即可自然长出多类烟火小物且零悬空', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  // 选取中心及相连邻居构成 10 格体素（6 格台基 + 3 格一层民居 + 1 格二层小楼）
  const centerIdx = grid.quads.reduce((bestIdx, q, idx, arr) => {
    const dCur = Math.hypot(q.center.x, q.center.z);
    const dBest = Math.hypot(arr[bestIdx].center.x, arr[bestIdx].center.z);
    return dCur < dBest ? idx : bestIdx;
  }, 0);

  const cluster: number[] = [centerIdx];
  const seen = new Set<number>([centerIdx]);
  for (let i = 0; i < cluster.length && cluster.length < 6; i++) {
    const q = grid.quads[cluster[i]];
    for (const edge of q.edges) {
      const nb = edge.neighborId;
      if (nb !== null && !seen.has(nb) && cluster.length < 6) {
        seen.add(nb);
        cluster.push(nb);
      }
    }
  }

  const voxels = new Map<string, VoxelData>();
  for (let i = 0; i < 6; i++) {
    const qid = cluster[i];
    voxels.set(`${qid},0`, { quadId: qid, y: 0, palette: 'fen', placedAt: i });
  }
  for (let i = 0; i < 3; i++) {
    const qid = cluster[i];
    voxels.set(`${qid},1`, { quadId: qid, y: 1, palette: 'fen', placedAt: 6 + i });
  }
  voxels.set(`${cluster[0]},2`, { quadId: cluster[0], y: 2, palette: 'fen', placedAt: 9 });
  assert.equal(voxels.size, 10, '十格随手搭样本应精确包含 10 块体素');

  const skel = evaluateSkeleton(grid, voxels, V2_DEFAULT_SEED, 1);
  const props = evaluateLifeProps(skel, V2_DEFAULT_SEED);
  const kinds = new Set(props.map((p) => p.kind));

  assert.ok(props.length >= 2, `随手搭 10 块应自然长出生活细节，当前=${props.length}`);
  assert.ok(kinds.size >= 2, `随手搭 10 块应至少出现 2 类小物，当前=${[...kinds].join(',')}`);
  for (const p of props) {
    assert.ok(
      Math.abs(p.pos.y - p.supportY) <= 0.025,
      `随手搭 10 块小物 ${p.kind} 悬空：pos.y=${p.pos.y}, supportY=${p.supportY}`,
    );
  }
  // 小于 6 格屋面不应生成烟囱（炊烟严格绑定有烟囱的屋顶）
  assert.equal(skel.anchors.filter((a) => a.kind === 'chimney').length, 0);
});

test('[B8] 生活细节全部进入现有合并网格，不增加绘制批次（<= 12）', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const skel = evaluateSkeleton(grid, demo, V2_DEFAULT_SEED, 1);
  const look = buildMiniatureLook(skel, grid);
  let drawCalls = 0;
  look.group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) drawCalls++;
  });
  look.dispose();
  assert.ok(drawCalls <= 12, `绘制批次超预算：${drawCalls} > 12`);
});
