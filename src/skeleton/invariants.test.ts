import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createV2Grid, createV2RandomIsland } from '../game/islands';
import { evaluateSkeleton } from './evaluate';
import { buildAllGalleryFixtures, type GalleryFixture } from './galleryFixtures';
import type { Skeleton } from './types';

interface TestCase {
  label: string;
  skeleton: Skeleton;
  fixture?: GalleryFixture;
}

const FIXTURES = buildAllGalleryFixtures();
const V2_GRID = createV2Grid(202605);
const RANDOM_SEEDS = [101, 202, 303, 404, 505, 606, 707, 808, 909, 1010];

const ALL_CASES: TestCase[] = [
  ...FIXTURES.map((f) => ({
    label: `${f.id}(${f.title})`,
    skeleton: evaluateSkeleton(f.grid, f.voxels, f.seed, 1),
    fixture: f,
  })),
  ...RANDOM_SEEDS.map((seed, idx) => ({
    label: `RandomIsland#${idx + 1}(seed=${seed})`,
    skeleton: evaluateSkeleton(V2_GRID, createV2RandomIsland(V2_GRID, seed), seed, 1),
  })),
];

// ======================== docs/05 第 7.1 节：骨架层几何不变量 ========================

test('[05-7.1] 高度场屋面函数 roofField.ts 存在且导出 roofHeightAt', () => {
  const roofFieldPath = path.resolve(import.meta.dirname, 'roofField.ts');
  assert.equal(
    fs.existsSync(roofFieldPath),
    true,
    '缺失 src/skeleton/roofField.ts（B1 任务要求导出纯函数 roofHeightAt）',
  );
});

test('[05-7.1] 石阶有效：每个河埠头前方一格为空水面且外侧再往外一格非建筑', () => {
  const violations: string[] = [];
  for (const tc of ALL_CASES) {
    const grid = tc.fixture ? tc.fixture.grid : V2_GRID;
    const plinthSet = new Set(tc.skeleton.plinths.map((p) => p.quadId));
    const houseQuadSet = new Set<number>();
    for (const m of tc.skeleton.masses) {
      for (const cell of m.cells) houseQuadSet.add(cell.quadId);
    }

    for (const p of tc.skeleton.plinths) {
      const q = grid.quads[p.quadId];
      for (const we of p.waterEdges) {
        if (!we.hasDock) continue;
        const n1 = q.edges[we.edgeIdx]?.neighborId;
        if (n1 === null || n1 === undefined) continue;
        if (plinthSet.has(n1) || houseQuadSet.has(n1)) {
          violations.push(`${tc.label} quad=${p.quadId} edge=${we.edgeIdx}: 前方一格 ${n1} 非空水面`);
          continue;
        }
        // 外侧再往外一格（取 n1 的对边邻格）也不应是建筑
        const n1Quad = grid.quads[n1];
        const oppEdge = (q.edges[we.edgeIdx].neighborEdgeIdx + 2) % 4;
        const n2 = n1Quad.edges[oppEdge]?.neighborId;
        if (n2 !== null && n2 !== undefined && houseQuadSet.has(n2)) {
          violations.push(`${tc.label} quad=${p.quadId} edge=${we.edgeIdx}: 前方二格 ${n2} 为建筑，河埠头前方不开阔`);
        }
      }
    }
  }
  assert.equal(violations.length, 0, `河埠头前方校验失败 (${violations.length} 处):\n${violations.slice(0, 8).join('\n')}`);
});

test('[05-7.1] 柱不重复：同一个角点同一层范围内最多一根吊脚柱', () => {
  const violations: string[] = [];
  for (const tc of ALL_CASES) {
    const stilts = tc.skeleton.supports.filter((s) => s.kind === 'stilt');
    // 检查当前支撑是否仍是按格子生成（未按角点去重）
    const seenCorner = new Map<string, number>();
    for (const s of stilts) {
      const key = `${Math.round(s.topPos.x * 20)}_${Math.round(s.topPos.z * 20)}_${s.level}`;
      seenCorner.set(key, (seenCorner.get(key) ?? 0) + 1);
      if ((seenCorner.get(key) ?? 0) > 1) {
        violations.push(`${tc.label} corner=${key} 出现重复吊脚柱`);
      }
    }
    // J14 或相邻悬空体素：检查是否带有角点柱元数据（B3 引入）
    const hasCornerColumnField = stilts.every((s) => 'cornerVertexId' in (s as unknown as Record<string, unknown>));
    if (stilts.length > 0 && !hasCornerColumnField) {
      violations.push(`${tc.label} 吊脚柱尚未按格子角点建模（缺少 cornerVertexId，仍为逐格四柱）`);
    }
  }
  assert.equal(violations.length, 0, `柱不重复校验失败 (${violations.length} 处):\n${violations.slice(0, 8).join('\n')}`);
});

test('[05-7.1] 柱落地：每根吊脚柱下端落在屋面、台基顶面或水面以下', () => {
  const violations: string[] = [];
  for (const tc of ALL_CASES) {
    for (const s of tc.skeleton.supports) {
      if (s.kind !== 'stilt') continue;
      if (s.bottomPos.y > 0.365 && s.bottomPos.y < 0.0) {
        violations.push(`${tc.label} stilt#${s.id} bottomY=${s.bottomPos.y} 悬空`);
      }
      // 若落入水面应延伸至水面以下 -0.3（docs/05 4.4）
      if (s.bottomPos.y <= 0.05 && s.bottomPos.y > -0.25) {
        violations.push(`${tc.label} stilt#${s.id} 落水柱脚 bottomY=${s.bottomPos.y} 未达水下 -0.3`);
      }
    }
  }
  assert.equal(violations.length, 0, `柱落地校验失败 (${violations.length} 处):\n${violations.slice(0, 8).join('\n')}`);
});

// ======================== docs/06 第 7.1 节：接缝不变量 ========================

test('[06-7.1] 屋面类型完备：每片屋面恰好落入 P1–P8 之一', () => {
  const validP = new Set(['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8']);
  const violations: string[] = [];
  for (const tc of ALL_CASES) {
    for (const r of tc.skeleton.roofs) {
      const pClass = (r as unknown as Record<string, unknown>).pClass;
      if (typeof pClass !== 'string' || !validP.has(pClass)) {
        violations.push(`${tc.label} roof#${r.id} 缺少 P1–P8 分类 (got=${String(pClass)})`);
      }
    }
  }
  assert.equal(violations.length, 0, `P 组屋面分类缺失 (${violations.length} 处):\n${violations.slice(0, 5).join('\n')}`);
});

test('[06-7.1] 屋面边缘完备：每条屋面边界边恰好落入 T1–T8 之一', () => {
  const validT = new Set(['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8']);
  const violations: string[] = [];
  for (const tc of ALL_CASES) {
    for (const r of tc.skeleton.roofs) {
      const edges = (r as unknown as Record<string, unknown>).edges as Array<Record<string, unknown>> | undefined;
      if (!Array.isArray(edges) || edges.length === 0) {
        violations.push(`${tc.label} roof#${r.id} 缺少边界边 edges 列表`);
        continue;
      }
      for (const e of edges) {
        if (typeof e.tClass !== 'string' || !validT.has(e.tClass)) {
          violations.push(`${tc.label} roof#${r.id} 存在未落入 T1–T8 的边界边`);
          break;
        }
      }
    }
  }
  assert.equal(violations.length, 0, `T 组屋面边缘分类缺失 (${violations.length} 处):\n${violations.slice(0, 5).join('\n')}`);
});

test('[06-7.1] 墙缝完备：每段外墙顶/底各落入 W1–W8 之一', () => {
  const validW = new Set(['W1', 'W2', 'W3', 'W4', 'W5', 'W6', 'W7', 'W8']);
  const violations: string[] = [];
  for (const tc of ALL_CASES) {
    for (const w of tc.skeleton.walls) {
      if (w.kind !== 'exterior') continue;
      const rec = w as unknown as Record<string, unknown>;
      if (typeof rec.wTop !== 'string' || !validW.has(rec.wTop) || typeof rec.wBottom !== 'string' || !validW.has(rec.wBottom)) {
        violations.push(`${tc.label} wall#${w.id} 缺少 wTop/wBottom (W1–W8) 分类`);
      }
    }
  }
  assert.equal(violations.length, 0, `W 组墙面水平缝分类缺失 (${violations.length} 处):\n${violations.slice(0, 5).join('\n')}`);
});

test('[06-7.1] 转角完备：每个角点每层落入 V1–V8 之一', () => {
  const violations: string[] = [];
  for (const tc of ALL_CASES) {
    const corners = (tc.skeleton as unknown as Record<string, unknown>).corners;
    if (!Array.isArray(corners) || corners.length === 0) {
      violations.push(`${tc.label} 骨架缺少 V1–V8 转角分类数组 corners`);
    }
  }
  assert.equal(violations.length, 0, `V 组转角分类缺失 (${violations.length} 处):\n${violations.slice(0, 5).join('\n')}`);
});

test('[06-7.1] 无重合墙角（V5）：不同占用段的墙角顶点水平距离 >= 0.10', () => {
  const j09 = ALL_CASES.find((c) => c.fixture?.id === 'J09')!;
  const j10 = ALL_CASES.find((c) => c.fixture?.id === 'J10')!;
  const violations: string[] = [];
  for (const tc of [j09, j10]) {
    // 检查两个不同 massId 的外墙端点在同层是否存在距离 < 0.10 的重合角点
    const ext = tc.skeleton.walls.filter((w) => w.kind === 'exterior');
    for (let i = 0; i < ext.length; i++) {
      for (let j = i + 1; j < ext.length; j++) {
        const a = ext[i];
        const b = ext[j];
        if (a.massId === b.massId || a.level !== b.level) continue;
        const ptsA = [a.a, a.b];
        const ptsB = [b.a, b.b];
        for (const pa of ptsA) {
          for (const pb of ptsB) {
            const dist = Math.hypot(pa.x - pb.x, pa.z - pb.z);
            if (dist < 0.1) {
              violations.push(`${tc.label} level=${a.level} mass#${a.massId} 与 mass#${b.massId} 角点距离=${dist.toFixed(4)} < 0.10`);
            }
          }
        }
      }
    }
  }
  assert.equal(violations.length, 0, `V5 重合墙角校验失败 (${violations.length} 处):\n${violations.slice(0, 6).join('\n')}`);
});

test('[06-7.1] 露台可达：J01 凹位露台识别为 P4 且至少有一扇门开向它', () => {
  const j01 = ALL_CASES.find((c) => c.fixture?.id === 'J01')!;
  const terraces = j01.skeleton.roofs.filter(
    (r) => (r as unknown as Record<string, unknown>).pClass === 'P4',
  );
  assert.ok(terraces.length >= 1, 'J01 未识别出 P4 露台');
  const doors = j01.skeleton.walls.filter((w) => w.level === 2 && w.opening === 'door');
  assert.ok(doors.length >= 1, 'J01 露台高墙未开向露台的门');
});

test('[06-7.1] 腰檐闭合：J05 异色齐平叠层生成闭合 W2 腰檐', () => {
  const j05 = ALL_CASES.find((c) => c.fixture?.id === 'J05')!;
  const waistEaves = j05.skeleton.walls.filter(
    (w) => (w as unknown as Record<string, unknown>).wBottom === 'W2',
  );
  assert.ok(waistEaves.length >= 4, `J05 未生成闭合 W2 腰檐（实际 ${waistEaves.length} 段）`);
});

test('[06-7.1] 分类确定性：同一组体素求值两次结果完全一致', () => {
  for (const f of FIXTURES) {
    const a = evaluateSkeleton(f.grid, f.voxels, f.seed, 1);
    const b = evaluateSkeleton(f.grid, f.voxels, f.seed, 1);
    assert.deepEqual(a, b, `${f.id} 两次求值不一致`);
  }
});
