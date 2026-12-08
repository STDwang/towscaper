import test from 'node:test';
import assert from 'node:assert/strict';
import { coordKey, setVoxel } from './gridLogic';
import {
  createInfiniteQuadGrid,
  ensureInfiniteGridAround,
  findQuadAtPoint,
  generateIrregularQuadGrid,
  getInfiniteGridChunkKeys,
} from './quadGrid';
import { deserializeIsland, remapLegacyIsland, serializeIsland } from './persist';

test('new island saves use the current grid version and retain placed cells', () => {
  const grid = generateIrregularQuadGrid(202605, 6);
  const voxels = new Map();
  setVoxel(grid, voxels, 0, 1, 'fen');

  const serialized = serializeIsland(voxels, 202605);
  const restored = deserializeIsland(serialized, grid);

  assert.equal(restored.version, 4);
  assert.equal(restored.voxels.size, 1);
  assert.equal(restored.voxels.has(coordKey(0, 1)), true);
});

test('infinite canvas expansion preserves cell ids and saves chunk ordering', () => {
  const seed = 202605;
  const grid = createInfiniteQuadGrid(seed);
  const originalCell = grid.quads[0];
  assert.ok(ensureInfiniteGridAround(grid, 120, -40, 8));
  assert.equal(grid.quads[originalCell.id], originalCell);
  for (const quad of grid.quads) {
    for (let edgeIdx = 0; edgeIdx < quad.edges.length; edgeIdx++) {
      const edge = quad.edges[edgeIdx];
      if (edge.neighborId === null) continue;
      const reverse = grid.quads[edge.neighborId].edges[edge.neighborEdgeIdx];
      assert.equal(reverse.neighborId, quad.id);
      assert.equal(reverse.neighborEdgeIdx, edgeIdx);
    }
  }

  const targetCell = findQuadAtPoint(grid, 120, -40);
  assert.ok(targetCell);
  const voxels = new Map();
  setVoxel(grid, voxels, targetCell.id, 0, 'fen');
  const serialized = serializeIsland(voxels, seed, getInfiniteGridChunkKeys(grid));
  const restored = deserializeIsland(serialized);
  const restoredGrid = createInfiniteQuadGrid(seed, restored.chunks);

  assert.equal(restoredGrid.quads[targetCell.id].center.x, targetCell.center.x);
  assert.equal(restoredGrid.quads[targetCell.id].center.z, targetCell.center.z);
  assert.equal(deserializeIsland(serialized, restoredGrid).voxels.has(coordKey(targetCell.id, 0)), true);
});

test('legacy saves map cell positions into the expanded canvas', () => {
  const seed = 202605;
  const legacyGrid = generateIrregularQuadGrid(seed, 6);
  const currentGrid = generateIrregularQuadGrid(seed, 8);
  const oldQuad = [...legacyGrid.quads].sort((a, b) => a.distFromOrigin - b.distFromOrigin)[0];
  const expectedQuad = findQuadAtPoint(currentGrid, oldQuad.center.x, oldQuad.center.z);
  assert.ok(expectedQuad);

  const loaded = deserializeIsland(
    JSON.stringify({ version: 2, seed, voxels: [[oldQuad.id, 1, 'fen']] }),
  );
  const migrated = remapLegacyIsland(loaded, legacyGrid, currentGrid);

  assert.equal(migrated.size, 1);
  assert.equal(migrated.has(coordKey(expectedQuad.id, 1)), true);
});
