import test from 'node:test';
import assert from 'node:assert/strict';
import { coordKey, type VoxelGrid } from './gridLogic';
import { createV2Grid, V2_DEFAULT_SEED } from './islands';
import {
  MAX_ACTIVE_PROP_SPROUTS,
  MAX_ACTIVE_WINDOW_FLASHES,
  PROP_SPROUT_DELAY_SEC,
  PROP_SPROUT_DURATION_SEC,
  WINDOW_FLASH_DELAY_SEC,
  WINDOW_FLASH_DURATION_SEC,
  PlacementChainController,
  evaluateWindowFlashIntensity,
  lifePropKey,
  selectNeighborWindowTarget,
  selectNewlyGrownProps,
} from './placementChain';
import { DEFAULT_PALETTE_ID } from './types';
import { SkeletonSession } from '../skeleton/incremental';
import { evaluateLifeProps } from '../skeleton/props';
import { evaluateWildlifePlan } from '../skeleton/wildlife';
import { buildMiniatureLook } from '../render/looks/miniature/buildMiniatureSkeleton';

function pickConnectedQuadCluster(seed: number, count: number): number[] {
  const quadGrid = createV2Grid(seed);
  // 选取距原点最近的一个 quad 作起点，BFS 扩出连通水巷集群
  let startId = 0;
  let bestDist = Infinity;
  for (const q of quadGrid.quads) {
    const d = Math.hypot(q.center.x, q.center.z);
    if (d < bestDist) {
      bestDist = d;
      startId = q.id;
    }
  }
  const visited = new Set<number>([startId]);
  const queue = [startId];
  const out: number[] = [];
  while (queue.length > 0 && out.length < count) {
    const id = queue.shift()!;
    out.push(id);
    const q = quadGrid.quads[id];
    if (!q) continue;
    const neighbors = q.edges
      .map((e) => e.neighborId)
      .filter((nid): nid is number => nid !== null && nid >= 0 && !visited.has(nid))
      .sort((a, b) => a - b);
    for (const nid of neighbors) {
      visited.add(nid);
      queue.push(nid);
    }
  }
  return out;
}

test('S6: window flash envelope rises smoothly, holds peak, and decays cleanly to zero', () => {
  assert.equal(evaluateWindowFlashIntensity(-0.05), 0);
  assert.equal(evaluateWindowFlashIntensity(0), 0);
  const rising = evaluateWindowFlashIntensity(0.09);
  assert.ok(rising > 0.1 && rising < 0.99, `expected smooth rise, got ${rising}`);
  const peak = evaluateWindowFlashIntensity(0.3);
  assert.equal(peak, 1);
  const fading = evaluateWindowFlashIntensity(0.65);
  assert.ok(fading > 0.05 && fading < 0.95, `expected smooth fade, got ${fading}`);
  assert.equal(evaluateWindowFlashIntensity(WINDOW_FLASH_DURATION_SEC), 0);
  assert.equal(evaluateWindowFlashIntensity(WINDOW_FLASH_DURATION_SEC + 0.5), 0);
});

test('S6: deterministic chain selects neighbor window, schedules +0.50s prop sprout, and repeats identically', () => {
  const quadGrid = createV2Grid(V2_DEFAULT_SEED);
  const cluster = pickConnectedQuadCluster(V2_DEFAULT_SEED, 6);

  const runOnce = () => {
    const grid: VoxelGrid = new Map();
    // 先搭基础 4 块台基 + 2 间一层邻屋
    const baseEdits = [
      { quadId: cluster[0], y: 0 },
      { quadId: cluster[1], y: 0 },
      { quadId: cluster[2], y: 0 },
      { quadId: cluster[3], y: 0 },
      { quadId: cluster[0], y: 1 },
      { quadId: cluster[1], y: 1 },
    ];
    for (const e of baseEdits) {
      grid.set(coordKey(e.quadId, e.y), {
        quadId: e.quadId,
        y: e.y,
        palette: DEFAULT_PALETTE_ID,
        placedAt: 0,
      });
    }
    const session = new SkeletonSession(quadGrid, grid, V2_DEFAULT_SEED, 0);
    const prevProps = evaluateLifeProps(session.getSkeleton(), V2_DEFAULT_SEED);

    // 落下一块相邻新屋（cluster[2], y=1）与一座新台基（cluster[4], y=0）
    const chain = new PlacementChainController();
    const outcomes = [];
    const newPlacements = [
      { quadId: cluster[2], y: 1, t: 1.0 },
      { quadId: cluster[4], y: 0, t: 2.0 },
      { quadId: cluster[4], y: 1, t: 3.0 },
    ];
    let lastProps = prevProps;
    for (const np of newPlacements) {
      grid.set(coordKey(np.quadId, np.y), {
        quadId: np.quadId,
        y: np.y,
        palette: DEFAULT_PALETTE_ID,
        placedAt: np.t,
      });
      session.applyEdit(grid, {
        type: 'add',
        quadId: np.quadId,
        y: np.y,
        palette: DEFAULT_PALETTE_ID,
        placedAt: np.t,
      });
      const skel = session.getSkeleton();
      const nextProps = evaluateLifeProps(skel, V2_DEFAULT_SEED);
      const q = quadGrid.quads[np.quadId];
      const outcome = chain.recordPlacement({
        now: np.t,
        placedCenter: { x: q.center.x, y: 0.4 + np.y * 0.8, z: q.center.z },
        placedQuadId: np.quadId,
        skeleton: skel,
        prevProps: lastProps,
        nextProps,
        startledBirdsCount: 1,
      });
      outcomes.push({
        flash: outcome.windowFlashTarget,
        sprouts: outcome.sproutedProps.map((p) => lifePropKey(p)),
        sproutStarts: Array.from(chain.getActivePropSproutMap(np.t).entries()),
      });
      lastProps = nextProps;
    }

    // 验证窗口暖亮在 +0.14s 前为 0，在 +0.42s 为正，在 +1.2s 回落为 0
    const beforeFlash = chain.sampleWindowFlashUniforms(3.0 + WINDOW_FLASH_DELAY_SEC - 0.02);
    const duringFlash = chain.sampleWindowFlashUniforms(3.0 + WINDOW_FLASH_DELAY_SEC + 0.25);
    const afterFlash = chain.sampleWindowFlashUniforms(
      3.0 + WINDOW_FLASH_DELAY_SEC + WINDOW_FLASH_DURATION_SEC + 0.1,
    );

    // 验证 +0.50s 延迟萌发精确对齐 PROP_SPROUT_DELAY_SEC
    const sproutMapAt3 = chain.getActivePropSproutMap(3.0);
    const sproutMapAfterSettled = chain.getActivePropSproutMap(
      3.0 + PROP_SPROUT_DELAY_SEC + PROP_SPROUT_DURATION_SEC + 0.2,
    );

    return {
      outcomes,
      beforeMax: Math.max(...beforeFlash.map((s) => s.intensity)),
      duringMax: Math.max(...duringFlash.map((s) => s.intensity)),
      afterMax: Math.max(...afterFlash.map((s) => s.intensity)),
      sproutMapAt3Size: sproutMapAt3.size,
      sproutMapAfterSettledSize: sproutMapAfterSettled.size,
      diag: chain.getDiagnostics(3.1),
    };
  };

  const a = runOnce();
  const b = runOnce();
  assert.deepEqual(a, b, 'two identical runs must produce bit-for-bit identical feedback chains');
  assert.ok(a.diag.windowFlashChains >= 2, 'neighbor window flashes should trigger on placements');
  assert.ok(a.diag.propSproutChains >= 1, 'newly grown life props should schedule +0.50s sprout');
  assert.ok(a.duringMax > 0.8, `window flash should peak warmly, got ${a.duringMax}`);
  assert.equal(a.afterMax, 0, 'window flash must settle cleanly to zero');
  assert.equal(a.sproutMapAfterSettledSize, 0, 'settled prop sprouts must prune cleanly');
  for (const out of a.outcomes) {
    for (const [, startTime] of out.sproutStarts) {
      assert.ok(
        Math.abs((startTime - Math.floor(startTime)) - PROP_SPROUT_DELAY_SEC) < 1e-6,
        `sprout start time must be offset by +0.50s, got ${startTime}`,
      );
    }
  }
});

test('S6: rapid clicking (30 placements in 1.5s) obeys hard anti-pileup caps and adds 0 extra meshes', () => {
  const quadGrid = createV2Grid(V2_DEFAULT_SEED);
  const cluster = pickConnectedQuadCluster(V2_DEFAULT_SEED, 22);
  const grid: VoxelGrid = new Map();
  const session = new SkeletonSession(quadGrid, grid, V2_DEFAULT_SEED, 0);
  const chain = new PlacementChainController();

  let prevProps = evaluateLifeProps(session.getSkeleton(), V2_DEFAULT_SEED);
  let t = 0;

  // 30 次高频连点（每 0.05s 落一块）
  for (let i = 0; i < 30; i++) {
    t += 0.05;
    const quadId = cluster[i % cluster.length];
    const y = i < cluster.length ? 0 : 1;
    const k = coordKey(quadId, y);
    if (grid.has(k)) continue;
    grid.set(k, { quadId, y, palette: DEFAULT_PALETTE_ID, placedAt: t });
    session.applyEdit(grid, {
      type: 'add',
      quadId,
      y,
      palette: DEFAULT_PALETTE_ID,
      placedAt: t,
    });
    const skel = session.getSkeleton();
    const nextProps = evaluateLifeProps(skel, V2_DEFAULT_SEED);
    const q = quadGrid.quads[quadId];
    chain.recordPlacement({
      now: t,
      placedCenter: { x: q.center.x, y: 0.4 + y * 0.8, z: q.center.z },
      placedQuadId: quadId,
      skeleton: skel,
      prevProps,
      nextProps,
      startledBirdsCount: i % 3 === 0 ? 1 : 0,
    });
    prevProps = nextProps;

    const diag = chain.getDiagnostics(t);
    assert.ok(
      diag.activeWindowFlashes <= MAX_ACTIVE_WINDOW_FLASHES,
      `activeWindowFlashes ${diag.activeWindowFlashes} exceeded cap ${MAX_ACTIVE_WINDOW_FLASHES}`,
    );
    assert.ok(
      diag.activePropSprouts <= MAX_ACTIVE_PROP_SPROUTS,
      `activePropSprouts ${diag.activePropSprouts} exceeded cap ${MAX_ACTIVE_PROP_SPROUTS}`,
    );
  }

  const peakDiag = chain.getDiagnostics(t);
  assert.ok(peakDiag.peakActiveFlashes <= MAX_ACTIVE_WINDOW_FLASHES);
  assert.ok(peakDiag.peakActiveSprouts <= MAX_ACTIVE_PROP_SPROUTS);

  // 验证携带 propSprouts 时合批网格数量完全不变（+0 Draw Calls）
  const skel = session.getSkeleton();
  const baselineLook = buildMiniatureLook(skel, quadGrid, undefined, V2_DEFAULT_SEED, {
    batched: true,
    lifeProps: prevProps,
  });
  const sproutLook = buildMiniatureLook(skel, quadGrid, undefined, V2_DEFAULT_SEED, {
    batched: true,
    lifeProps: prevProps,
    propSprouts: chain.getActivePropSproutMap(t),
  });
  assert.equal(
    sproutLook.group.children.length,
    baselineLook.group.children.length,
    'S6 prop sprouts must add 0 extra meshes / Draw Calls',
  );
  baselineLook.dispose();
  sproutLook.dispose();

  // 静置 2.5s 后全部活跃动画清空
  const settledDiag = chain.getDiagnostics(t + 2.5);
  assert.equal(settledDiag.activeWindowFlashes, 0);
  assert.equal(settledDiag.activePropSprouts, 0);
});

test('S6: casual 10-block build from empty island yields >= 5 distinct life traces deterministically', () => {
  const quadGrid = createV2Grid(V2_DEFAULT_SEED);
  const cluster = pickConnectedQuadCluster(V2_DEFAULT_SEED, 7);
  const grid: VoxelGrid = new Map();

  // 从空岛随手搭 10 块：6 块连通临水台基 + 4 块屋舍（含二层）
  const tenBlocks: Array<{ quadId: number; y: number }> = [
    { quadId: cluster[0], y: 0 },
    { quadId: cluster[1], y: 0 },
    { quadId: cluster[2], y: 0 },
    { quadId: cluster[3], y: 0 },
    { quadId: cluster[4], y: 0 },
    { quadId: cluster[5], y: 0 },
    { quadId: cluster[0], y: 1 },
    { quadId: cluster[1], y: 1 },
    { quadId: cluster[2], y: 1 },
    { quadId: cluster[0], y: 2 },
  ];

  const session = new SkeletonSession(quadGrid, grid, V2_DEFAULT_SEED, 0);
  for (let i = 0; i < tenBlocks.length; i++) {
    const b = tenBlocks[i];
    grid.set(coordKey(b.quadId, b.y), {
      quadId: b.quadId,
      y: b.y,
      palette: DEFAULT_PALETTE_ID,
      placedAt: i * 0.6,
    });
    session.applyEdit(grid, {
      type: 'add',
      quadId: b.quadId,
      y: b.y,
      palette: DEFAULT_PALETTE_ID,
      placedAt: i * 0.6,
    });
  }

  const skel = session.getSkeleton();
  const props = evaluateLifeProps(skel, V2_DEFAULT_SEED);
  const wildlife = evaluateWildlifePlan(skel, props, V2_DEFAULT_SEED);
  const chimneys = skel.anchors.filter((a) => a.kind === 'chimney').length;

  const traceTypes = new Set<string>(props.map((p) => p.kind));
  if (chimneys > 0) traceTypes.add('chimney_smoke');
  if (wildlife.sparrowPerches.length > 0) traceTypes.add('sparrow');
  if (wildlife.egretPerches.length > 0) traceTypes.add('egret');
  if (wildlife.roofCats.length > 0) traceTypes.add('roof_cat');
  if (wildlife.driftingBoats.length > 0) traceTypes.add('drifting_boat');
  if (wildlife.umbrellaWalkers.length > 0) traceTypes.add('umbrella_walker');

  assert.ok(
    traceTypes.size >= 5,
    `10-block island must yield >= 5 distinct life trace types, got ${traceTypes.size}: [${Array.from(traceTypes).join(', ')}]`,
  );

  // 确认邻窗选择与新增小物筛选在 10 块岛上可正常工作
  const q0 = quadGrid.quads[cluster[1]];
  const winTarget = selectNeighborWindowTarget(skel, { x: q0.center.x, y: 0.9, z: q0.center.z }, cluster[1]);
  assert.ok(winTarget !== null, '10-block cluster should expose a valid neighbor window target');
  const newlyGrown = selectNewlyGrownProps([], props, { x: q0.center.x, y: 0.9, z: q0.center.z }, 2);
  assert.ok(newlyGrown.length >= 1, 'newly grown prop selection should return at least 1 prop');
});
