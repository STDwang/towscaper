import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { coordKey, GRID_Y, removeVoxel, setVoxel, type VoxelGrid } from '../game/gridLogic';
import { VoxelHistory } from '../game/history';
import {
  clearIslandStorage,
  deserializeIsland,
  loadIslandFromStorage,
  saveIslandToStorage,
  serializeIsland,
  type StorageLike,
} from '../game/persist';
import { generateIrregularQuadGrid } from '../game/quadGrid';
import type { PaletteId } from '../game/types';
import { evaluateSkeleton } from './evaluate';
import { applyEditIncremental, SkeletonSession, type EditOp } from './incremental';

const PALETTES: readonly PaletteId[] = ['ink', 'wood', 'slate'];

/** 确定性测试用 PRNG（严禁使用 Math.random） */
function createDeterministicRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('G5 增量正确性：20 组随机编辑序列逐块增量求值与全量求值完全深度相等', () => {
  const grid = generateIrregularQuadGrid(202605, 3);
  const islandSeed = 20261206;

  for (let seq = 0; seq < 20; seq++) {
    const rand = createDeterministicRng(10000 + seq * 977);
    const voxels: VoxelGrid = new Map();
    let incSkeleton = applyEditIncremental(
      null,
      grid,
      voxels,
      { type: 'remove', quadId: 0, y: 0 },
      islandSeed,
    );

    const steps = 35;
    for (let step = 0; step < steps; step++) {
      const doRemove = voxels.size > 4 && rand() < 0.3;
      let edit: EditOp;

      if (doRemove) {
        const keys = Array.from(voxels.keys());
        const pickKey = keys[Math.floor(rand() * keys.length)];
        const v = voxels.get(pickKey)!;
        removeVoxel(voxels, v.quadId, v.y);
        edit = { type: 'remove', quadId: v.quadId, y: v.y };
      } else {
        const quadId = Math.floor(rand() * grid.quads.length);
        const y = Math.floor(rand() * GRID_Y);
        const palette = PALETTES[Math.floor(rand() * PALETTES.length)];
        const placedAt = step + 1;
        // 若该处已有块则覆盖删除再写，或跳过未变化位置
        if (voxels.has(coordKey(quadId, y))) {
          removeVoxel(voxels, quadId, y);
        }
        setVoxel(grid, voxels, quadId, y, palette, placedAt);
        edit = { type: 'add', quadId, y, palette, placedAt };
      }

      incSkeleton = applyEditIncremental(incSkeleton, grid, voxels, edit, islandSeed);

      // 每 5 步以及最后一步与全量求值严格深度比对
      if ((step + 1) % 5 === 0 || step === steps - 1) {
        const fullSkeleton = evaluateSkeleton(grid, voxels, islandSeed, incSkeleton.revision);
        assert.deepStrictEqual(
          incSkeleton,
          fullSkeleton,
          `seq=${seq}, step=${step} incremental skeleton diverged from full evaluation`,
        );
      }
    }
  }
});

test('G5 撤销与重做：随机编辑 200 步（含一键清空）后全撤销回初始态、再全重做回终态', () => {
  const grid = generateIrregularQuadGrid(202605, 3);
  const rand = createDeterministicRng(54321);
  const seed = 778899;

  const voxels: VoxelGrid = new Map();
  // 预设少量初始体素作为初始态
  setVoxel(grid, voxels, 0, 0, 'ink', 0);
  setVoxel(grid, voxels, 0, 1, 'ink', 0);
  const initialSkeleton = evaluateSkeleton(grid, voxels, seed, 0);
  const initialKeys = Array.from(voxels.entries()).sort(([a], [b]) => a.localeCompare(b));

  const history = new VoxelHistory(256);
  const totalSteps = 200;

  for (let i = 0; i < totalSteps; i++) {
    // 第 120 步插入一次「清空全岛」，验证清空可撤销
    if (i === 120 && voxels.size > 0) {
      history.recordClear(voxels);
      voxels.clear();
      continue;
    }

    const doRemove = voxels.size > 3 && rand() < 0.32;
    if (doRemove) {
      const keys = Array.from(voxels.keys());
      const pick = voxels.get(keys[Math.floor(rand() * keys.length)])!;
      removeVoxel(voxels, pick.quadId, pick.y);
      history.recordRemove(pick);
    } else {
      // 找到一个空位放置，确保每步都是真实有效变更
      let placed = false;
      for (let attempt = 0; attempt < 20; attempt++) {
        const quadId = Math.floor(rand() * grid.quads.length);
        const y = Math.floor(rand() * GRID_Y);
        if (!voxels.has(coordKey(quadId, y))) {
          const pal = PALETTES[Math.floor(rand() * PALETTES.length)];
          setVoxel(grid, voxels, quadId, y, pal, i + 1);
          history.recordPlace(quadId, y, pal, i + 1);
          placed = true;
          break;
        }
      }
      assert.equal(placed, true);
    }
  }

  assert.equal(history.undoCount, totalSteps);
  const finalSkeleton = evaluateSkeleton(grid, voxels, seed, 0);
  const finalKeys = Array.from(voxels.entries()).sort(([a], [b]) => a.localeCompare(b));

  // 全部撤销 200 步 -> 回到初始态
  let undoSteps = 0;
  while (history.canUndo) {
    history.undo(voxels);
    undoSteps++;
  }
  assert.equal(undoSteps, totalSteps);
  assert.equal(history.redoCount, totalSteps);
  assert.deepStrictEqual(
    Array.from(voxels.entries()).sort(([a], [b]) => a.localeCompare(b)),
    initialKeys,
  );
  assert.deepStrictEqual(evaluateSkeleton(grid, voxels, seed, 0), initialSkeleton);

  // 全部重做 200 步 -> 回到终态
  let redoSteps = 0;
  while (history.canRedo) {
    history.redo(voxels);
    redoSteps++;
  }
  assert.equal(redoSteps, totalSteps);
  assert.deepStrictEqual(
    Array.from(voxels.entries()).sort(([a], [b]) => a.localeCompare(b)),
    finalKeys,
  );
  assert.deepStrictEqual(evaluateSkeleton(grid, voxels, seed, 0), finalSkeleton);
});

test('G5 存档导出导入：文本序列化与 localStorage 往返后骨架完全一致', () => {
  const grid = generateIrregularQuadGrid(202605, 3);
  const rand = createDeterministicRng(991122);
  const seed = 314159;

  const voxels: VoxelGrid = new Map();
  for (let i = 0; i < 45; i++) {
    const quadId = Math.floor(rand() * grid.quads.length);
    const y = Math.floor(rand() * 4);
    const pal = PALETTES[Math.floor(rand() * PALETTES.length)];
    // 存档不保留运行时时间戳，统一以 placedAt=0 对比
    setVoxel(grid, voxels, quadId, y, pal, 0);
  }

  const expectedSkeleton = evaluateSkeleton(grid, voxels, seed, 0);

  // 1) 文本导出导入往返
  const exported = serializeIsland(voxels, seed);
  const imported = deserializeIsland(exported, grid);
  assert.equal(imported.seed, seed);
  assert.equal(imported.voxels.size, voxels.size);
  assert.deepStrictEqual(
    evaluateSkeleton(grid, imported.voxels, imported.seed, 0),
    expectedSkeleton,
  );

  // 2) 确定性：再次导出文本完全一致
  assert.equal(serializeIsland(imported.voxels, imported.seed), exported);

  // 3) StorageLike 适配往返与损坏容错
  const mem = new Map<string, string>();
  const mockStorage: StorageLike = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => {
      mem.set(k, v);
    },
    removeItem: (k) => {
      mem.delete(k);
    },
  };

  assert.equal(saveIslandToStorage(voxels, seed, mockStorage), true);
  const loaded = loadIslandFromStorage(grid, mockStorage);
  assert.ok(loaded !== null);
  assert.deepStrictEqual(
    evaluateSkeleton(grid, loaded.voxels, loaded.seed, 0),
    expectedSkeleton,
  );

  clearIslandStorage(mockStorage);
  assert.equal(loadIslandFromStorage(grid, mockStorage), null);

  assert.throws(() => deserializeIsland('not-json'));
  assert.throws(() => deserializeIsland(JSON.stringify({ version: 99, seed: 1, voxels: [] })));
});

test('G5 性能门禁：400 体素岛单次编辑骨架增量更新耗时 <= 8 ms', () => {
  // 使用 6 环大网格（约 350+ 格，符合 docs/03 第 2 节规模），铺设恰好 400 个体素
  const largeGrid = generateIrregularQuadGrid(202605, 6);
  const rand = createDeterministicRng(202606);
  const seed = 888888;

  const voxels: VoxelGrid = new Map();
  let quadCursor = 0;
  while (voxels.size < 400) {
    const quadId = quadCursor % largeGrid.quads.length;
    const pal = PALETTES[Math.floor(quadId / 8) % PALETTES.length];
    // 先铺台基再叠 1..3 层房屋，形成真实连片水乡聚落
    for (let y = 0; y < 3 && voxels.size < 400; y++) {
      setVoxel(largeGrid, voxels, quadId, y, pal, 0);
    }
    quadCursor++;
  }
  assert.equal(voxels.size, 400);

  const session = new SkeletonSession(largeGrid, voxels, seed, 0);

  // 预热 V8 JIT（10 次增删）
  for (let i = 0; i < 10; i++) {
    const q = Math.floor(rand() * largeGrid.quads.length);
    const y = 3;
    setVoxel(largeGrid, voxels, q, y, 'ink', i);
    session.applyEdit(voxels, { type: 'add', quadId: q, y, palette: 'ink', placedAt: i });
    removeVoxel(voxels, q, y);
    session.applyEdit(voxels, { type: 'remove', quadId: q, y });
  }

  // 实测 60 次单块编辑耗时
  const durationsMs: number[] = [];
  for (let i = 0; i < 60; i++) {
    const q = Math.floor(rand() * largeGrid.quads.length);
    const y = i % 2 === 0 ? 3 : 2;
    const existed = voxels.has(coordKey(q, y));
    let edit: EditOp;
    if (existed) {
      removeVoxel(voxels, q, y);
      edit = { type: 'remove', quadId: q, y };
    } else {
      const pal = PALETTES[i % PALETTES.length];
      setVoxel(largeGrid, voxels, q, y, pal, 100 + i);
      edit = { type: 'add', quadId: q, y, palette: pal, placedAt: 100 + i };
    }

    const t0 = performance.now();
    session.applyEdit(voxels, edit);
    const dt = performance.now() - t0;
    durationsMs.push(dt);
  }

  // 校验压测后的增量结果仍与全量求值严格一致
  const finalInc = session.getSkeleton();
  const finalFull = evaluateSkeleton(largeGrid, voxels, seed, finalInc.revision);
  assert.deepStrictEqual(finalInc, finalFull);

  durationsMs.sort((a, b) => a - b);
  const p50 = durationsMs[Math.floor(durationsMs.length * 0.5)];
  const p95 = durationsMs[Math.floor(durationsMs.length * 0.95)];
  const max = durationsMs[durationsMs.length - 1];

  console.log(
    `[T2.6 perf] quads=${largeGrid.quads.length}, voxels=${voxels.size}, edits=${durationsMs.length} -> P50=${p50.toFixed(3)}ms, P95=${p95.toFixed(3)}ms, Max=${max.toFixed(3)}ms`,
  );

  assert.ok(p50 <= 8, `expected P50 <= 8ms, got ${p50.toFixed(3)}ms`);
  assert.ok(p95 <= 8, `expected P95 <= 8ms, got ${p95.toFixed(3)}ms`);
});
