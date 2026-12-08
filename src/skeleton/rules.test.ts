import test from 'node:test';
import assert from 'node:assert/strict';
import { setVoxel, type VoxelGrid } from '../game/gridLogic';
import { generateIrregularQuadGrid } from '../game/quadGrid';
import type { IrregularQuadGrid, QuadCell, QuadEdge, Vec2 } from '../game/types';
import { EAVE_OVERHANG, LAYER_HEIGHT, PLINTH_HEIGHT } from './constants';
import { evaluateSkeleton } from './evaluate';
import { hashFloat, hashU32 } from './hash';
import type { Skeleton } from './types';
import { buildAllGalleryFixtures } from './galleryFixtures';

/**
 * 构造纯规则四边形测试网格（cols x rows，每格边长 cellSize，CCW-from-+Y 绕向），
 * 与 IrregularQuadGrid 拓扑和绕向约定完全一致，用于精确复现图鉴 C01–C08 标准构型。
 */
function createRegularQuadGrid(cols: number, rows: number, cellSize = 1.04): IrregularQuadGrid {
  const vertices: Vec2[] = [];
  const vertIdx = (cx: number, rz: number) => rz * (cols + 1) + cx;

  for (let rz = 0; rz <= rows; rz++) {
    for (let cx = 0; cx <= cols; cx++) {
      vertices.push({ x: cx * cellSize, z: rz * cellSize });
    }
  }

  const quadIdx = (c: number, r: number) => r * cols + c;
  const vertexToQuads: number[][] = Array.from({ length: vertices.length }, () => []);
  const quads: QuadCell[] = [];

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = quadIdx(c, r);
      // CCW viewed from +Y (+X right, +Z down):
      // (c,r) -> (c,r+1) -> (c+1,r+1) -> (c+1,r)
      // Edge 0: West  (-X), Edge 1: South (+Z), Edge 2: East (+X), Edge 3: North (-Z)
      const v0 = vertIdx(c, r);
      const v1 = vertIdx(c, r + 1);
      const v2 = vertIdx(c + 1, r + 1);
      const v3 = vertIdx(c + 1, r);
      const vertIndices: [number, number, number, number] = [v0, v1, v2, v3];
      for (const vi of vertIndices) {
        vertexToQuads[vi].push(id);
      }

      const verts: [Vec2, Vec2, Vec2, Vec2] = [
        { ...vertices[v0] },
        { ...vertices[v1] },
        { ...vertices[v2] },
        { ...vertices[v3] },
      ];

      const edges: [QuadEdge, QuadEdge, QuadEdge, QuadEdge] = [
        {
          neighborId: c > 0 ? quadIdx(c - 1, r) : null,
          neighborEdgeIdx: c > 0 ? 2 : -1,
          vA: v0,
          vB: v1,
        },
        {
          neighborId: r < rows - 1 ? quadIdx(c, r + 1) : null,
          neighborEdgeIdx: r < rows - 1 ? 3 : -1,
          vA: v1,
          vB: v2,
        },
        {
          neighborId: c < cols - 1 ? quadIdx(c + 1, r) : null,
          neighborEdgeIdx: c < cols - 1 ? 0 : -1,
          vA: v2,
          vB: v3,
        },
        {
          neighborId: r > 0 ? quadIdx(c, r - 1) : null,
          neighborEdgeIdx: r > 0 ? 1 : -1,
          vA: v3,
          vB: v0,
        },
      ];

      const center: Vec2 = {
        x: (c + 0.5) * cellSize,
        z: (r + 0.5) * cellSize,
      };

      quads.push({
        id,
        vertIndices,
        verts,
        edges,
        center,
        distFromOrigin: Math.hypot(center.x, center.z),
        area: cellSize * cellSize,
      });
    }
  }

  return {
    vertices,
    quads,
    vertexToQuads,
    radius: Math.max(cols, rows) * cellSize * 0.5,
  };
}

/** 构造 7x7 规则网格上的坐标转 quadId 助手 */
const REG_COLS = 7;
const REG_ROWS = 7;
const REG_GRID = createRegularQuadGrid(REG_COLS, REG_ROWS);
const qid = (c: number, r: number) => r * REG_COLS + c;
const TEST_SEED = 20261206;

/** 生成骨架的结构化确定性快照摘要，用于图鉴 C01–C08 回归比对 */
function skeletonSnapshot(sk: Skeleton) {
  return {
    plinthCount: sk.plinths.length,
    waterEdgeCount: sk.plinths.reduce((acc, p) => acc + p.waterEdges.length, 0),
    massCount: sk.masses.length,
    massSizes: sk.masses.map((m) => m.cells.length),
    wallCount: sk.walls.length,
    wallKinds: {
      exterior: sk.walls.filter((w) => w.kind === 'exterior').length,
      party: sk.walls.filter((w) => w.kind === 'party').length,
      gable: sk.walls.filter((w) => w.kind === 'gable').length,
    },
    horseHeadCount: sk.walls.filter((w) => w.horseHeadTop === true).length,
    roofKinds: sk.roofs.map((r) => ({
      kind: r.kind,
      level: r.level,
      cells: r.cellIds.length,
      hasRidge: r.ridge !== null,
      eaveCorners: r.eaveCorners.length,
    })),
    featureKinds: sk.features.map((f) => f.kind),
  };
}

test('hash: deterministic distribution without Math.random', () => {
  const a = hashU32(12, 1, TEST_SEED, 100);
  const b = hashU32(12, 1, TEST_SEED, 100);
  assert.equal(a, b);
  assert.notEqual(hashU32(12, 1, TEST_SEED, 100), hashU32(13, 1, TEST_SEED, 100));

  let dockHits = 0;
  const total = 500;
  for (let i = 0; i < total; i++) {
    const f = hashFloat(i, 0, TEST_SEED, 100);
    assert.ok(f >= 0 && f < 1);
    if (hashU32(i, 0, TEST_SEED, 100) % 5 === 0) dockHits++;
  }
  // 1/5 概率在 500 次采样中应落在合理区间 [70, 130]
  assert.ok(dockHits >= 70 && dockHits <= 130, `expected ~100 dock hits, got ${dockHits}`);
});

test('C01 单格台基：验证 R1 石台基与 4 条临水驳岸边', () => {
  const voxels: VoxelGrid = new Map();
  setVoxel(REG_GRID, voxels, qid(3, 3), 0, 'ink', 1);

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 1);
  assert.equal(sk.revision, 1);
  assert.equal(sk.seed, TEST_SEED);
  assert.equal(sk.plinths.length, 1);
  assert.equal(sk.plinths[0].height, PLINTH_HEIGHT);
  assert.equal(sk.plinths[0].corners.length, 4);
  assert.equal(sk.plinths[0].waterEdges.length, 4);
  assert.equal(sk.masses.length, 0);
  assert.equal(sk.walls.length, 0);
  assert.equal(sk.roofs.length, 0);
  assert.equal(sk.openWater.length, REG_GRID.quads.length - 1);

  assert.deepStrictEqual(skeletonSnapshot(sk), {
    plinthCount: 1,
    waterEdgeCount: 4,
    massCount: 0,
    massSizes: [],
    wallCount: 0,
    wallKinds: { exterior: 0, party: 0, gable: 0 },
    horseHeadCount: 0,
    roofKinds: [],
    featureKinds: sk.features.map((f) => f.kind),
  });
});

test('C02 一排 5 格台基临水：验证 R1 驳岸合并与 R2 约 1/5 概率河埠头', () => {
  const voxels: VoxelGrid = new Map();
  for (let c = 1; c <= 5; c++) {
    setVoxel(REG_GRID, voxels, qid(c, 3), 0, 'ink', c);
  }

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 2);
  assert.equal(sk.plinths.length, 5);
  // 5 格一字排开：两端各 3 条临水边，中间 3 格各 2 条临水边，共 12 条临水边
  const totalWaterEdges = sk.plinths.reduce((s, p) => s + p.waterEdges.length, 0);
  assert.equal(totalWaterEdges, 12);

  const dockEdges = sk.plinths.flatMap((p) => p.waterEdges).filter((e) => e.hasDock);
  const dockFeatures = sk.features.filter((f) => f.kind === 'dock');
  const dockAnchors = sk.anchors.filter((a) => a.kind === 'dock');
  assert.equal(dockFeatures.length, dockEdges.length);
  assert.equal(dockAnchors.length, dockEdges.length);

  // 扫描若干确定性种子，验证河埠头总占比稳定在约 1/5（[12%, 28%]）且非零
  let multiSeedDocks = 0;
  const seeds = 40;
  for (let s = 1; s <= seeds; s++) {
    const res = evaluateSkeleton(REG_GRID, voxels, s * 97, 1);
    multiSeedDocks += res.features.filter((f) => f.kind === 'dock').length;
  }
  const ratio = multiSeedDocks / (seeds * 12);
  assert.ok(ratio > 0.12 && ratio < 0.28, `expected dock ratio ~0.2, got ${ratio.toFixed(3)}`);
});

test('C03 台基上单格单层：验证 R15 攒尖亭、R4 外墙标记与 R7 临水开洞', () => {
  const voxels: VoxelGrid = new Map();
  setVoxel(REG_GRID, voxels, qid(3, 3), 0, 'ink', 1);
  setVoxel(REG_GRID, voxels, qid(3, 3), 1, 'ink', 2);

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 3);
  assert.equal(sk.masses.length, 1);
  assert.equal(sk.masses[0].cells.length, 1);
  assert.equal(sk.masses[0].lastEditedAt, 2);
  assert.equal(sk.roofs.length, 1);
  assert.equal(sk.roofs[0].kind, 'spire');
  assert.equal(sk.roofs[0].ridge, null);
  assert.equal(sk.roofs[0].eaveCorners.length, 4);
  assert.equal(sk.walls.length, 4);
  for (const w of sk.walls) {
    assert.equal(w.facing, 'water');
    assert.equal(w.touchesGround, true);
    assert.equal(w.underEave, true);
    assert.equal(w.height, LAYER_HEIGHT);
    assert.ok(w.opening === 'backdoor' || w.opening === 'window');
  }
  assert.ok(sk.features.some((f) => f.kind === 'pavilion'));
});

test('C04 一排 4 格同色单层：验证 R3 打通、R4 外墙、R9 单屋脊双坡、R10 两端山墙', () => {
  const voxels: VoxelGrid = new Map();
  for (let c = 1; c <= 4; c++) {
    setVoxel(REG_GRID, voxels, qid(c, 3), 0, 'ink', c);
    setVoxel(REG_GRID, voxels, qid(c, 3), 1, 'ink', c + 10);
  }

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 4);
  // 合并成 1 栋长屋
  assert.equal(sk.masses.length, 1);
  assert.equal(sk.masses[0].cells.length, 4);

  // R3：内部 3 条共边不生墙，仅外围 10 段墙
  assert.equal(sk.walls.length, 10);
  const gables = sk.walls.filter((w) => w.kind === 'gable');
  const exteriors = sk.walls.filter((w) => w.kind === 'exterior');
  // R10：两端共 2 段山墙，两侧共 8 段长边外墙
  assert.equal(gables.length, 2);
  assert.equal(exteriors.length, 8);
  for (const g of gables) {
    assert.equal(g.opening, 'none');
    // 山墙外法线应沿 X 轴（屋脊方向）
    assert.ok(Math.abs(g.outward.x) > 0.99);
  }

  // R9：1 片双坡屋面、1 条沿 X 轴的屋脊、连续外轮廓、4 个起翘檐角
  assert.equal(sk.roofs.length, 1);
  const roof = sk.roofs[0];
  assert.equal(roof.kind, 'gable');
  assert.equal(roof.cellIds.length, 4);
  assert.ok(roof.ridge !== null);
  const ridgeDx = Math.abs(roof.ridge[1].x - roof.ridge[0].x);
  const ridgeDz = Math.abs(roof.ridge[1].z - roof.ridge[0].z);
  assert.ok(ridgeDx > 3.0 && ridgeDz < 1e-6, `ridge should run along X axis: dx=${ridgeDx}, dz=${ridgeDz}`);
  assert.equal(roof.eaveCorners.length, 4);

  assert.deepStrictEqual(skeletonSnapshot(sk), {
    plinthCount: 4,
    waterEdgeCount: 10,
    massCount: 1,
    massSizes: [4],
    wallCount: 10,
    wallKinds: { exterior: 8, party: 0, gable: 2 },
    horseHeadCount: 0,
    roofKinds: [{ kind: 'gable', level: 1, cells: 4, hasRidge: true, eaveCorners: 4 }],
    featureKinds: sk.features.map((f) => f.kind),
  });
});

test('C05 一排 4 格两两异色：验证 R5 分户墙与马头墙（horseHeadTop = true）', () => {
  const voxels: VoxelGrid = new Map();
  for (let c = 1; c <= 4; c++) {
    const pal = c <= 2 ? 'ink' : 'wood';
    setVoxel(REG_GRID, voxels, qid(c, 3), 0, pal, c);
    setVoxel(REG_GRID, voxels, qid(c, 3), 1, pal, c + 10);
  }

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 5);
  assert.equal(sk.masses.length, 2);
  assert.deepStrictEqual(
    sk.masses.map((m) => m.cells.length),
    [2, 2],
  );

  // 中间交界处 1 面分户墙且两侧屋面同高 -> horseHeadTop = true
  const partyWalls = sk.walls.filter((w) => w.kind === 'party');
  assert.equal(partyWalls.length, 1);
  assert.equal(partyWalls[0].horseHeadTop, true);
  assert.equal(partyWalls[0].opening, 'none');

  // 最左端和最右端 2 面外墙被 R10 标为山墙，中间分户墙保持 party 不被 R10 覆盖
  const gableWalls = sk.walls.filter((w) => w.kind === 'gable');
  assert.equal(gableWalls.length, 2);
  assert.equal(sk.roofs.length, 2);
  assert.ok(sk.roofs.every((r) => r.kind === 'gable' && r.ridge !== null));
});

test('C06 L 形 5 格同色：验证 R9 屋面合并、连续轮廓与 5 个外凸起翘檐角', () => {
  const voxels: VoxelGrid = new Map();
  // L 形：(1,2), (2,2), (3,2), (3,3), (3,4)
  const coords: Array<[number, number]> = [
    [1, 2],
    [2, 2],
    [3, 2],
    [3, 3],
    [3, 4],
  ];
  coords.forEach(([c, r], idx) => {
    setVoxel(REG_GRID, voxels, qid(c, r), 0, 'ink', idx + 1);
    setVoxel(REG_GRID, voxels, qid(c, r), 1, 'ink', idx + 10);
  });

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 6);
  assert.equal(sk.masses.length, 1);
  assert.equal(sk.roofs.length, 1);
  const roof = sk.roofs[0];
  assert.equal(roof.kind, 'gable');
  assert.equal(roof.cellIds.length, 5);
  assert.ok(roof.ridge !== null);
  // 5 格 L 形有 12 条外边界边 -> 12 个轮廓顶点，其中 5 个外凸直角檐角（1 个内凹斜沟角不计入起翘外角）
  assert.equal(roof.outline.length, 12);
  assert.equal(roof.eaveCorners.length, 5);
  assert.equal(sk.walls.length, 12);
});

test('C07 3 乘 3 同色：验证 R11 屋面片宽度达 3 格触发 courtyard 内坡天井', () => {
  const voxels: VoxelGrid = new Map();
  for (let r = 2; r <= 4; r++) {
    for (let c = 2; c <= 4; c++) {
      setVoxel(REG_GRID, voxels, qid(c, r), 0, 'slate', 1);
      setVoxel(REG_GRID, voxels, qid(c, r), 1, 'slate', 2);
    }
  }

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 7);
  assert.equal(sk.masses.length, 1);
  assert.equal(sk.masses[0].cells.length, 9);
  assert.equal(sk.walls.length, 12); // 3x3 仅最外圈 12 段外墙，内部完全打通
  assert.equal(sk.roofs.length, 1);
  assert.equal(sk.roofs[0].kind, 'courtyard');
  assert.equal(sk.roofs[0].cellIds.length, 9);
  assert.equal(sk.roofs[0].eaveCorners.length, 4);
});

test('C08 2 层长屋上层缩进一格：验证 R9 披檐 lean_to、贴高墙收口、R4 roof 朝向与 R6/R8 开洞', () => {
  const voxels: VoxelGrid = new Map();
  // 前排 (r=4) 放一排台基做沿河街面，检验 R6 临街开洞
  for (let c = 1; c <= 4; c++) {
    setVoxel(REG_GRID, voxels, qid(c, 4), 0, 'ink', 1);
  }
  // r=3 放 4 格 1 层，上层 (y=2) 缩进一格，仅 c=1..3 有 2 层，c=4 露出形成单坡披檐
  for (let c = 1; c <= 4; c++) {
    setVoxel(REG_GRID, voxels, qid(c, 3), 0, 'ink', 2);
    setVoxel(REG_GRID, voxels, qid(c, 3), 1, 'ink', 3);
    if (c <= 3) {
      setVoxel(REG_GRID, voxels, qid(c, 3), 2, 'ink', 4);
    }
  }

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 8);
  assert.equal(sk.masses.length, 1);
  assert.equal(sk.masses[0].cells.length, 7);
  assert.equal(sk.roofs.length, 2);

  const leanToRoof = sk.roofs.find((r) => r.level === 1);
  const topRoof = sk.roofs.find((r) => r.level === 2);
  assert.ok(leanToRoof);
  assert.ok(topRoof);
  assert.equal(leanToRoof.kind, 'lean_to');
  assert.deepStrictEqual(leanToRoof.cellIds, [qid(4, 3)]);
  assert.ok(leanToRoof.ridge !== null);
  // 贴高墙侧（c=4 的西边 x = 4 * 1.04）应贴墙收口不向西外扩
  const wallX = 4 * 1.04;
  const minOutlineX = Math.min(...leanToRoof.outline.map((p) => p.x));
  assert.ok(
    Math.abs(minOutlineX - wallX) < 1e-6,
    `lean_to should flush against high wall at x=${wallX}, got minOutlineX=${minOutlineX}`,
  );
  // 自由出檐侧（东边 x = 5 * 1.04）应向外偏移 EAVE_OVERHANG
  const maxOutlineX = Math.max(...leanToRoof.outline.map((p) => p.x));
  assert.ok(Math.abs(maxOutlineX - (5 * 1.04 + EAVE_OVERHANG)) < 1e-3);

  assert.equal(topRoof.kind, 'gable');
  assert.equal(topRoof.cellIds.length, 3);

  // R4：2 层东端（c=3 面向 c=4 下层屋面）外墙 facing 应为 'roof'
  const roofFacingWalls = sk.walls.filter((w) => w.level === 2 && w.facing === 'roof');
  assert.equal(roofFacingWalls.length, 1);

  // R6：1 层临街非山墙外墙（c=1..3 南侧面向 r=4 台基）开洞只能是 door / shopfront / window；
  // c=4 南侧是 lean_to 披檐的短边山墙（kind === 'gable'），opening 为 'none'
  const streetExteriorWalls = sk.walls.filter(
    (w) => w.level === 1 && w.facing === 'street' && w.kind === 'exterior',
  );
  const streetGableWalls = sk.walls.filter(
    (w) => w.level === 1 && w.facing === 'street' && w.kind === 'gable',
  );
  assert.equal(streetExteriorWalls.length, 3);
  assert.equal(streetGableWalls.length, 1);
  assert.equal(streetGableWalls[0].opening, 'none');
  for (const w of streetExteriorWalls) {
    assert.ok(w.opening === 'door' || w.opening === 'shopfront' || w.opening === 'window');
  }

  // R8：2 层临水（北侧面向 r=2 水面，下方是同体块 1 层外墙）外墙开洞为 window 或 balcony
  const l2WaterWalls = sk.walls.filter(
    (w) => w.level === 2 && w.facing === 'water' && w.kind === 'exterior',
  );
  assert.equal(l2WaterWalls.length, 3);
  for (const w of l2WaterWalls) {
    assert.ok(w.opening === 'window' || w.opening === 'balcony');
  }

  // 跨多个种子验证 R6（door/shopfront）与 R8（balcony）均可被确定性触发
  let sawDoor = false;
  let sawShopfront = false;
  let sawBalcony = false;
  for (let s = 1; s <= 30; s++) {
    const res = evaluateSkeleton(REG_GRID, voxels, s * 131, 1);
    for (const w of res.walls) {
      if (w.opening === 'door') sawDoor = true;
      if (w.opening === 'shopfront') sawShopfront = true;
      if (w.opening === 'balcony') sawBalcony = true;
    }
  }
  assert.equal(sawDoor, true, 'R6 should produce door across seeds');
  assert.equal(sawShopfront, true, 'R6 should produce shopfront across seeds');
  assert.equal(sawBalcony, true, 'R8 should produce balcony across seeds');
});

test('C09 二层向水面挑出一格：验证 R12 挑楼斜撑 corbel', () => {
  const voxels: VoxelGrid = new Map();
  // 主楼 (3,3) 落地 2 层
  setVoxel(REG_GRID, voxels, qid(3, 3), 0, 'ink', 1);
  setVoxel(REG_GRID, voxels, qid(3, 3), 1, 'ink', 2);
  setVoxel(REG_GRID, voxels, qid(3, 3), 2, 'ink', 3);
  // 向东挑出一格 (4,3) 位于 2 层，下方 (4,3) y=0,1 均为水
  setVoxel(REG_GRID, voxels, qid(4, 3), 2, 'ink', 4);

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 9);
  assert.equal(sk.masses.length, 1);
  assert.equal(sk.supports.length, 1);
  const sup = sk.supports[0];
  assert.equal(sup.kind, 'corbel');
  assert.equal(sup.quadId, qid(4, 3));
  assert.equal(sup.level, 2);
  assert.equal(sup.massId, sk.masses[0].id);
  // 斜撑方向应指向依托主楼 (-X)
  assert.ok(sup.dir.x < -0.99);
});

test('悬空相连的上层房屋不能把同样悬空的邻格当作斜撑支点', () => {
  const voxels: VoxelGrid = new Map();
  setVoxel(REG_GRID, voxels, qid(3, 3), 2, 'ink', 1);
  setVoxel(REG_GRID, voxels, qid(4, 3), 2, 'ink', 2);

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 91);
  assert.ok(sk.supports.length > 0);
  assert.ok(sk.supports.every((support) => support.kind === 'stilt'));
  assert.ok(sk.supports.every((support) => support.bottomPos.y === -0.3));
});

test('连续挑出多格的临水房屋使用直达水下的吊脚柱', () => {
  const voxels: VoxelGrid = new Map();
  for (const c of [2, 3]) {
    setVoxel(REG_GRID, voxels, qid(c, 3), 0, 'ink', 1);
    setVoxel(REG_GRID, voxels, qid(c, 3), 1, 'ink', 2);
    setVoxel(REG_GRID, voxels, qid(c, 3), 2, 'ink', 3);
  }
  for (const c of [4, 5]) {
    setVoxel(REG_GRID, voxels, qid(c, 3), 2, 'ink', 4);
  }

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 92);
  const overhangSupports = sk.supports.filter(
    (support) => support.quadId === qid(4, 3) || support.quadId === qid(5, 3),
  );
  assert.equal(overhangSupports.length, 6);
  assert.ok(overhangSupports.every((support) => support.kind === 'stilt'));
  assert.ok(overhangSupports.every((support) => support.bottomPos.y === -0.3));
});

test('C10 两栋隔一格水二层相连：验证 R13 石拱廊桥 arch_bridge 与过街楼 street_arch', () => {
  // 1) 下方为水 -> arch_bridge
  const bridgeVoxels: VoxelGrid = new Map();
  for (const c of [2, 4]) {
    setVoxel(REG_GRID, bridgeVoxels, qid(c, 3), 0, 'ink', 1);
    setVoxel(REG_GRID, bridgeVoxels, qid(c, 3), 1, 'ink', 2);
    setVoxel(REG_GRID, bridgeVoxels, qid(c, 3), 2, 'ink', 3);
  }
  // 中间 (3,3) 仅在 2 层相连，下方为水
  setVoxel(REG_GRID, bridgeVoxels, qid(3, 3), 2, 'ink', 4);

  const skBridge = evaluateSkeleton(REG_GRID, bridgeVoxels, TEST_SEED, 10);
  assert.equal(skBridge.supports.length, 1);
  const arch = skBridge.supports[0];
  assert.equal(arch.kind, 'arch_bridge');
  assert.equal(arch.quadId, qid(3, 3));
  assert.equal(arch.level, 2);
  assert.equal(arch.bottomPos.y, 0);
  assert.ok(Math.abs(arch.dir.x) > 0.99);

  // 2) 下方为台基 -> street_arch（过街楼）
  const streetArchVoxels: VoxelGrid = new Map(bridgeVoxels);
  setVoxel(REG_GRID, streetArchVoxels, qid(3, 3), 0, 'ink', 5);
  const skStreet = evaluateSkeleton(REG_GRID, streetArchVoxels, TEST_SEED, 11);
  assert.equal(skStreet.supports.length, 1);
  assert.equal(skStreet.supports[0].kind, 'street_arch');
  assert.equal(skStreet.supports[0].bottomPos.y, PLINTH_HEIGHT);
});

test('C11 悬空的孤立体素：验证 R14 吊脚柱按角点建模、不重复且落到水面以下或下方台基', () => {
  // 1) 悬空在水面上方：4 个角点各生成 1 根去重吊脚柱，柱脚下探至水面以下 -0.3
  const waterStilt: VoxelGrid = new Map();
  setVoxel(REG_GRID, waterStilt, qid(3, 3), 2, 'wood', 1);
  const sk1 = evaluateSkeleton(REG_GRID, waterStilt, TEST_SEED, 12);
  assert.equal(sk1.supports.length, 4);
  for (const s of sk1.supports) {
    assert.equal(s.kind, 'stilt');
    assert.equal(s.quadId, qid(3, 3));
    assert.equal(s.level, 2);
    assert.equal(s.bottomPos.y, -0.3);
    assert.equal(s.dir.y, -1);
    assert.equal(typeof s.cornerVertexId, 'number');
    assert.equal(s.touchesWater, true);
  }

  // 2) 下方存在第 0 层台基时，吊脚柱落到台基顶面
  const plinthStilt: VoxelGrid = new Map(waterStilt);
  setVoxel(REG_GRID, plinthStilt, qid(3, 3), 0, 'wood', 2);
  const sk2 = evaluateSkeleton(REG_GRID, plinthStilt, TEST_SEED, 13);
  assert.equal(sk2.supports.length, 4);
  for (const s of sk2.supports) {
    assert.equal(s.kind, 'stilt');
    assert.equal(s.bottomPos.y, PLINTH_HEIGHT);
    assert.equal(s.touchesWater, false);
  }
});

test('C12 单格 4 层：验证 R16 阁 Feature(tower) 与顶层攒尖顶 spire', () => {
  const voxels: VoxelGrid = new Map();
  setVoxel(REG_GRID, voxels, qid(3, 3), 0, 'slate', 1);
  setVoxel(REG_GRID, voxels, qid(3, 3), 1, 'slate', 2);
  setVoxel(REG_GRID, voxels, qid(3, 3), 2, 'slate', 3);
  setVoxel(REG_GRID, voxels, qid(3, 3), 3, 'slate', 4);
  setVoxel(REG_GRID, voxels, qid(3, 3), 4, 'slate', 5);

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 14);
  assert.equal(sk.masses.length, 1);
  assert.equal(sk.masses[0].cells.length, 4);
  assert.equal(sk.roofs.length, 1);
  assert.equal(sk.roofs[0].kind, 'spire');
  assert.equal(sk.roofs[0].ridge, null);
  assert.equal(sk.roofs[0].level, 4);

  const towers = sk.features.filter((f) => f.kind === 'tower');
  assert.equal(towers.length, 1);
  assert.equal(towers[0].quadId, qid(3, 3));
  assert.equal(towers[0].massId, sk.masses[0].id);
  // 阁不应误报为单层亭
  assert.equal(sk.features.filter((f) => f.kind === 'pavilion').length, 0);
});

test('C13 四面围合一格水与 R18 天井院：验证 R17 pond 与 R18 courtyard_yard + tree_spot', () => {
  const voxels: VoxelGrid = new Map();
  const ring: Array<[number, number]> = [
    [2, 3],
    [4, 3],
    [3, 2],
    [3, 4],
  ];
  for (const [c, r] of ring) {
    setVoxel(REG_GRID, voxels, qid(c, r), 0, 'ink', 1);
    setVoxel(REG_GRID, voxels, qid(c, r), 1, 'ink', 2);
  }

  // 1) 中间 (3,3) 为空水面 -> R17 pond，且该格不生成 boat_spot
  const skPond = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 15);
  const ponds = skPond.features.filter((f) => f.kind === 'pond');
  assert.equal(ponds.length, 1);
  assert.equal(ponds[0].quadId, qid(3, 3));
  const centerPos = REG_GRID.quads[qid(3, 3)].center;
  const boatInPond = skPond.anchors.some(
    (a) =>
      a.kind === 'boat_spot' &&
      Math.hypot(a.pos.x - centerPos.x, a.pos.z - centerPos.z) < 1e-4,
  );
  assert.equal(boatInPond, false);

  // 2) 中间 (3,3) 铺上第 0 层台基（上方无房）-> R18 courtyard_yard + tree_spot
  const yardVoxels: VoxelGrid = new Map(voxels);
  setVoxel(REG_GRID, yardVoxels, qid(3, 3), 0, 'ink', 3);
  const skYard = evaluateSkeleton(REG_GRID, yardVoxels, TEST_SEED, 16);
  assert.equal(skYard.features.filter((f) => f.kind === 'pond').length, 0);
  const yards = skYard.features.filter((f) => f.kind === 'courtyard_yard');
  assert.equal(yards.length, 1);
  assert.equal(yards[0].quadId, qid(3, 3));
  const treeInYard = skYard.anchors.some(
    (a) =>
      a.kind === 'tree_spot' &&
      Math.hypot(a.pos.x - centerPos.x, a.pos.z - centerPos.z) < 1e-4,
  );
  assert.equal(treeInYard, true);
});

test('C14 沿河街屋（台基 2 格宽 + 靠里 6 格 2 层房屋）：验证 R6/R7/R8/R19 与全部 6 类挂点', () => {
  const voxels: VoxelGrid = new Map();
  // c = 1..6（6 格长），r = 3 为沿河空台基，r = 2 为靠里 6 格 2 层房屋（下方带台基，合共台基 2 格宽）
  for (let c = 1; c <= 6; c++) {
    setVoxel(REG_GRID, voxels, qid(c, 3), 0, 'ink', c);
    setVoxel(REG_GRID, voxels, qid(c, 2), 0, 'ink', c + 10);
    setVoxel(REG_GRID, voxels, qid(c, 2), 1, 'ink', c + 20);
    setVoxel(REG_GRID, voxels, qid(c, 2), 2, 'ink', c + 30);
  }

  const sk = evaluateSkeleton(REG_GRID, voxels, TEST_SEED, 17);
  assert.equal(sk.plinths.length, 12);
  assert.equal(sk.masses.length, 1);
  assert.equal(sk.masses[0].cells.length, 12);
  assert.equal(sk.roofs.length, 1);
  assert.equal(sk.roofs[0].cellIds.length, 6);

  // R6：1 层临街（南侧面向 r=3 台基）6 段外墙
  const l1Street = sk.walls.filter(
    (w) => w.level === 1 && w.facing === 'street' && w.kind === 'exterior',
  );
  assert.equal(l1Street.length, 6);
  for (const w of l1Street) {
    assert.ok(w.opening === 'door' || w.opening === 'shopfront' || w.opening === 'window');
  }

  // R7：1 层临水外墙共 8 段（北侧面向 r=1 水面 6 段 + 东西两端 1 层临水外墙 2 段）
  const l1Water = sk.walls.filter(
    (w) => w.level === 1 && w.facing === 'water' && w.kind === 'exterior',
  );
  assert.equal(l1Water.length, 8);
  for (const w of l1Water) {
    assert.ok(w.opening === 'backdoor' || w.opening === 'window');
  }

  // R8：2 层临水外墙为 window 或 balcony
  const l2Water = sk.walls.filter(
    (w) => w.level === 2 && w.facing === 'water' && w.kind === 'exterior',
  );
  assert.equal(l2Water.length, 6);
  for (const w of l2Water) {
    assert.ok(w.opening === 'window' || w.opening === 'balcony');
  }

  // R19：6 格屋面精确生成 1 个烟囱挂点
  const chimneys = sk.anchors.filter((a) => a.kind === 'chimney');
  assert.equal(chimneys.length, 1);
  assert.equal(chimneys[0].massId, sk.masses[0].id);

  // 其余环境与建筑挂点均应存在
  const eaveCorners = sk.anchors.filter((a) => a.kind === 'eave_corner');
  const rainChains = sk.anchors.filter((a) => a.kind === 'rain_chain');
  const treeSpots = sk.anchors.filter((a) => a.kind === 'tree_spot');
  const boatSpots = sk.anchors.filter((a) => a.kind === 'boat_spot');

  assert.equal(eaveCorners.length, 4);
  assert.ok(rainChains.length >= 2, `expected >= 2 waterfront rain_chain anchors, got ${rainChains.length}`);
  assert.equal(treeSpots.length, 6); // r=3 沿河 6 格临水空台基
  assert.ok(boatSpots.length >= 6, `expected >= 6 waterfront boat_spot anchors, got ${boatSpots.length}`);

  // 验证全部 6 类挂点（含 dock）在确定性种子范围内完整产出
  let sawDock = sk.anchors.some((a) => a.kind === 'dock');
  if (!sawDock) {
    for (let s = 1; s <= 10; s++) {
      const res = evaluateSkeleton(REG_GRID, voxels, s * 73, 1);
      if (res.anchors.some((a) => a.kind === 'dock')) {
        sawDock = true;
        break;
      }
    }
  }
  assert.equal(sawDock, true);
});

test('J16 高差一层露台与台基相邻：生成带尺寸的确定性楼梯特征', () => {
  const fixture = buildAllGalleryFixtures().find((item) => item.id === 'J16');
  assert.ok(fixture, 'J16 楼梯构型必须存在');

  const skeleton = evaluateSkeleton(fixture.grid, fixture.voxels, fixture.seed, 1);
  const stairs = skeleton.features.filter((feature) => feature.kind === 'staircase');
  assert.equal(stairs.length, 1);
  assert.equal(stairs[0].massId, skeleton.roofs.find((roof) => roof.pClass === 'P4')?.massId);

  const geometry = stairs[0].staircase;
  assert.ok(geometry, '楼梯特征应携带生成斜梯所需的端点与尺寸');
  assert.ok(geometry.upper.y > geometry.lower.y);
  assert.ok(geometry.width > 0);
  assert.ok(geometry.stepCount >= 5);

  const repeated = evaluateSkeleton(fixture.grid, fixture.voxels, fixture.seed, 1)
    .features.filter((feature) => feature.kind === 'staircase');
  assert.deepStrictEqual(stairs, repeated);
});

test('确定性测试：同一组体素（规则网格与真实不规则网格）求值两次完全深度相等且与插入顺序无关', () => {
  const irregGrid = generateIrregularQuadGrid(202605);
  const interior = irregGrid.quads.filter((q) => q.edges.every((e) => e.neighborId !== null));
  assert.ok(interior.length >= 10);

  const selected = interior.slice(0, 10);
  const v1: VoxelGrid = new Map();
  const v2: VoxelGrid = new Map();

  // 正序插入
  selected.forEach((q, idx) => {
    const pal = idx < 6 ? 'ink' : 'wood';
    setVoxel(irregGrid, v1, q.id, 0, pal, idx);
    setVoxel(irregGrid, v1, q.id, 1, pal, idx + 20);
    if (idx % 2 === 0) {
      setVoxel(irregGrid, v1, q.id, 2, pal, idx + 40);
    }
  });

  // 逆序插入相同体素
  [...selected].reverse().forEach((q) => {
    const idx = selected.indexOf(q);
    const pal = idx < 6 ? 'ink' : 'wood';
    if (idx % 2 === 0) {
      setVoxel(irregGrid, v2, q.id, 2, pal, idx + 40);
    }
    setVoxel(irregGrid, v2, q.id, 1, pal, idx + 20);
    setVoxel(irregGrid, v2, q.id, 0, pal, idx);
  });

  const skA = evaluateSkeleton(irregGrid, v1, TEST_SEED, 99);
  const skB = evaluateSkeleton(irregGrid, v1, TEST_SEED, 99);
  const skC = evaluateSkeleton(irregGrid, v2, TEST_SEED, 99);

  assert.deepStrictEqual(skA, skB);
  assert.deepStrictEqual(skA, skC);
  assert.ok(skA.masses.length >= 1);
  assert.ok(skA.roofs.length >= 1);
  assert.ok(skA.walls.length >= 1);
});
