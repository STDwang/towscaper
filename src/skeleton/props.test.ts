import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createV2DemoIsland, createV2Grid, createV2RandomIsland, V2_DEFAULT_SEED } from '../game/islands';
import { buildMiniatureLook } from '../render/looks/miniature/buildMiniatureSkeleton';
import { evaluateSkeleton } from './evaluate';
import { getGalleryFixtureById } from './galleryFixtures';
import { evaluateLifeProps } from './props';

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

test('[B8] 小物不悬空、屋脊白鹭 1..3 只且天井院必有一棵树', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const demoSkel = evaluateSkeleton(grid, demo, V2_DEFAULT_SEED, 1);
  const demoProps = evaluateLifeProps(demoSkel, V2_DEFAULT_SEED);

  for (const p of demoProps) {
    assert.ok(
      Math.abs(p.pos.y - p.supportY) <= 0.025,
      `小物 ${p.kind} 悬空：pos.y=${p.pos.y}, supportY=${p.supportY}`,
    );
    if (p.kind === 'boat') {
      assert.equal(p.pos.y, 0, '乌篷小船应吃水贴于 y=0 水面');
    }
  }

  const egrets = demoProps.filter((p) => p.kind === 'ridge_egret');
  assert.ok(egrets.length >= 1 && egrets.length <= 3, `全岛白鹭应为 1..3 只，当前=${egrets.length}`);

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

test('[B8] 生活细节全部进入现有合并网格，不增加绘制批次（<= 12）', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const skel = evaluateSkeleton(grid, demo, V2_DEFAULT_SEED, 1);
  const look = buildMiniatureLook(skel);
  let drawCalls = 0;
  look.group.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) drawCalls++;
  });
  look.dispose();
  assert.ok(drawCalls <= 12, `绘制批次超预算：${drawCalls} > 12`);
});
