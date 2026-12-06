import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evalQuadUV,
  findQuadAtPoint,
  generateIrregularQuadGrid,
  pointInQuad,
} from './quadGrid';
import {
  coordKey,
  createDemoIsland,
  createRandomIsland,
  evaluateTopology,
  evalSpringScale,
  removeVoxel,
  setVoxel,
  type VoxelGrid,
} from './gridLogic';

const GRID = generateIrregularQuadGrid(202605);

test('irregular quad grid generates valid convex manifold quads with symmetric adjacency', () => {
  assert.ok(GRID.quads.length >= 60, `expected >= 60 quads, got ${GRID.quads.length}`);

  for (const q of GRID.quads) {
    assert.ok(q.area > 0.2, `quad ${q.id} area too small: ${q.area}`);
    // Centroid must lie strictly inside its own quad
    assert.equal(pointInQuad(q, q.center.x, q.center.z), true);
    const found = findQuadAtPoint(GRID, q.center.x, q.center.z);
    assert.equal(found?.id, q.id);

    // Bilinear UV corners match exact vertex coordinates
    const p0 = evalQuadUV(q, 0, 0);
    const p2 = evalQuadUV(q, 1, 1);
    assert.ok(Math.hypot(p0.x - q.verts[0].x, p0.z - q.verts[0].z) < 1e-6);
    assert.ok(Math.hypot(p2.x - q.verts[2].x, p2.z - q.verts[2].z) < 1e-6);

    // Edge neighbor symmetry check
    for (let ei = 0; ei < 4; ei++) {
      const e = q.edges[ei];
      if (e.neighborId !== null) {
        const nbr = GRID.quads[e.neighborId];
        assert.equal(nbr.edges[e.neighborEdgeIdx].neighborId, q.id);
      }
    }
  }
});

test('Wonder 1: 烟雨断桥 triggers at y=1 over empty water flanked on opposite quad edges', () => {
  const interior = GRID.quads.find((q) => q.edges.every((e) => e.neighborId !== null))!;
  const voxels: VoxelGrid = new Map();
  const n0 = interior.edges[0].neighborId!;
  const n2 = interior.edges[2].neighborId!;

  setVoxel(GRID, voxels, n0, 0, 'ink');
  setVoxel(GRID, voxels, n2, 0, 'ink');
  setVoxel(GRID, voxels, interior.id, 1, 'ink');

  const res = evaluateTopology(GRID, voxels);
  assert.equal(res.activeWonders.has('bridge'), true);
  const bridge = res.cells.find((c) => c.key === coordKey(interior.id, 1));
  assert.equal(bridge?.role, 'bridge');
  assert.equal(bridge?.bridgeSpanPair, 0);

  // Filling water below cancels the bridge
  setVoxel(GRID, voxels, interior.id, 0, 'ink');
  assert.equal(evaluateTopology(GRID, voxels).activeWonders.has('bridge'), false);
});

test('Wonder 2: 曲径通幽 triggers on empty y=0 quad surrounded on all 4 edges', () => {
  const interior = GRID.quads.find((q) => q.edges.every((e) => e.neighborId !== null))!;
  const voxels: VoxelGrid = new Map();

  for (const e of interior.edges) {
    setVoxel(GRID, voxels, e.neighborId!, 0, 'ink');
  }

  const res = evaluateTopology(GRID, voxels);
  assert.equal(res.activeWonders.has('courtyard'), true);
  assert.equal(res.courtyards.length, 1);
  assert.equal(res.courtyards[0].quad.id, interior.id);

  // Opening one side removes courtyard wonder
  removeVoxel(voxels, interior.edges[0].neighborId!, 0);
  assert.equal(evaluateTopology(GRID, voxels).activeWonders.has('courtyard'), false);
});

test('Wonder 3: 摘星楼 triggers when quad stacks continuously to y >= 3', () => {
  const q = GRID.quads[5];
  const voxels: VoxelGrid = new Map();
  setVoxel(GRID, voxels, q.id, 0, 'ink');
  setVoxel(GRID, voxels, q.id, 1, 'ink');
  setVoxel(GRID, voxels, q.id, 2, 'ink');
  assert.equal(evaluateTopology(GRID, voxels).activeWonders.has('pagoda'), false);

  setVoxel(GRID, voxels, q.id, 3, 'ink');
  const res = evaluateTopology(GRID, voxels);
  assert.equal(res.activeWonders.has('pagoda'), true);
  const top = res.cells.find((c) => c.key === coordKey(q.id, 3));
  assert.equal(top?.role, 'pagoda');
});

test('Wonder 4: 湖心亭 triggers on isolated y=0 quad with empty neighbors and anchors boat', () => {
  const interior = GRID.quads.find((q) => q.edges.every((e) => e.neighborId !== null))!;
  const voxels: VoxelGrid = new Map();
  setVoxel(GRID, voxels, interior.id, 0, 'ink');

  const res = evaluateTopology(GRID, voxels);
  assert.equal(res.activeWonders.has('pavilion'), true);
  const pav = res.cells.find((c) => c.key === coordKey(interior.id, 0));
  assert.equal(pav?.role, 'pavilion');
  assert.ok(pav?.boatAnchor);

  // Connecting a neighbor converts pavilion into merged residence
  setVoxel(GRID, voxels, interior.edges[0].neighborId!, 0, 'ink');
  assert.equal(evaluateTopology(GRID, voxels).activeWonders.has('pavilion'), false);
});

test('connected neighbors compute merged flags and soft corner AO values', () => {
  const interior = GRID.quads.find((q) => q.edges.every((e) => e.neighborId !== null))!;
  const nbrId = interior.edges[1].neighborId!;
  const voxels: VoxelGrid = new Map();
  setVoxel(GRID, voxels, interior.id, 0, 'ink');
  setVoxel(GRID, voxels, nbrId, 0, 'ink');

  const res = evaluateTopology(GRID, voxels);
  const cell = res.cells.find((c) => c.voxel.quadId === interior.id)!;
  assert.equal(cell.connected[1], true);
  assert.equal(cell.connected[0], false);
  for (const ao of cell.bottomCornerAo) {
    assert.ok(ao >= 0.55 && ao <= 1.0);
  }
});

test('createDemoIsland contains pre-built 烟雨断桥 and 曲径通幽 on irregular quad grid', () => {
  const voxels = createDemoIsland(GRID, 'ink');
  assert.ok(voxels.size >= 12);
  const res = evaluateTopology(GRID, voxels);
  assert.equal(res.activeWonders.has('bridge'), true);
  assert.equal(res.activeWonders.has('courtyard'), true);
  assert.equal(res.activeWonders.has('pagoda'), false);
  assert.equal(res.activeWonders.has('pavilion'), false);
});

test('createRandomIsland produces deterministic layouts with wonders', () => {
  const g1 = createRandomIsland(GRID, 'wood', 778899);
  const g2 = createRandomIsland(GRID, 'wood', 778899);
  assert.equal(g1.size, g2.size);
  const res = evaluateTopology(GRID, g1);
  assert.equal(res.activeWonders.has('courtyard'), true);
  assert.equal(res.activeWonders.has('bridge'), true);
});

test('evalSpringScale overshoots above 1.0 mid-animation and settles cleanly at 1.0', () => {
  assert.ok(evalSpringScale(0) < 0.05);
  const peak = Math.max(evalSpringScale(0.12), evalSpringScale(0.15), evalSpringScale(0.18));
  assert.ok(peak > 1.02);
  assert.equal(evalSpringScale(0.28), 1);
});

test('cantilevered elevated blocks classify into corbel brackets and tall water stilts with zero floating cells', () => {
  const tower = GRID.quads.find((q) => q.edges.every((e) => e.neighborId !== null))!;
  const midId = tower.edges[0].neighborId!;
  const midQuad = GRID.quads[midId];
  const oppEdge = (tower.edges[0].neighborEdgeIdx + 2) % 4;
  const tipId = midQuad.edges[oppEdge].neighborId!;

  const voxels: VoxelGrid = new Map();
  // Build a 3-story tower at `tower` (y=0,1,2)
  setVoxel(GRID, voxels, tower.id, 0, 'ink');
  setVoxel(GRID, voxels, tower.id, 1, 'ink');
  setVoxel(GRID, voxels, tower.id, 2, 'ink');
  // Extend a 2-block high sky-wing at y=2: midId (adjacent to tower y=1) -> tipId (cantilevered over open water!)
  setVoxel(GRID, voxels, midId, 2, 'ink');
  setVoxel(GRID, voxels, tipId, 2, 'ink');

  const res = evaluateTopology(GRID, voxels);
  const towerTop = res.cells.find((c) => c.key === coordKey(tower.id, 2))!;
  const midCell = res.cells.find((c) => c.key === coordKey(midId, 2))!;
  const tipCell = res.cells.find((c) => c.key === coordKey(tipId, 2))!;

  assert.equal(towerTop.supportMode, 'solid');
  assert.equal(midCell.supportMode, 'corbel');
  assert.equal(midCell.corbelEdges.some(Boolean), true);
  assert.equal(tipCell.supportMode, 'stilt');
  assert.equal(tipCell.stiltDropLayers, 2);
  assert.equal(tipCell.stiltReachesWater, true);
});

