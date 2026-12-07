import { register } from 'node:module';
import * as THREE from 'three';

// 为 Node 环境注册 Vite `?url` 静态资源后缀的轻量加载钩子，以直接运行真实的 buildCineSkeleton.ts
const hookSource = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier.includes('?url') || /\\.(jpg|png|hdr)$/i.test(specifier)) {
    return { shortCircuit: true, url: 'data:text/javascript,export default ' + JSON.stringify(specifier) + ';' };
  }
  return nextResolve(specifier, context);
}
export async function load(url, context, nextLoad) {
  if (url.includes('?url') || /\\.(jpg|png|hdr)(\\?.*)?$/i.test(url)) {
    return { shortCircuit: true, format: 'module', source: 'export default ' + JSON.stringify(url) + ';' };
  }
  return nextLoad(url, context);
}
`;
register('data:text/javascript,' + encodeURIComponent(hookSource));

import { setVoxel, type VoxelGrid } from '../../../src/game/gridLogic';
import { createV2DemoIsland, createV2Grid, V2_DEFAULT_SEED } from '../../../src/game/islands';
import { toLegacyPaletteId, type IrregularQuadGrid, type LegacyPaletteId, type PaletteId, type QuadCell, type QuadEdge, type Vec2 } from '../../../src/game/types';
import { evaluateSkeleton } from '../../../src/skeleton/evaluate';
import type { CineMaterialLibrary } from '../../../src/render/looks/cine/cineMaterials';

const { buildCineLook } = await import('../../../src/render/looks/cine/buildCineSkeleton');
const { CINE_PALETTE_COLORS } = await import('../../../src/render/looks/cine/cineMaterials');

/** 创建无网络 IO 的材质桩（保留与真实 CineMaterialLibrary 一致的三色板材质对象引用，便于断言材质映射） */
function createHeadlessCineMaterials(): CineMaterialLibrary {
  const wallByPalette: Record<LegacyPaletteId, THREE.MeshStandardMaterial> = {
    ink: new THREE.MeshStandardMaterial({ color: CINE_PALETTE_COLORS.ink.wall, vertexColors: true }),
    wood: new THREE.MeshStandardMaterial({ color: CINE_PALETTE_COLORS.wood.wall, vertexColors: true }),
    slate: new THREE.MeshStandardMaterial({ color: CINE_PALETTE_COLORS.slate.wall, vertexColors: true }),
  };
  const woodByPalette: Record<LegacyPaletteId, THREE.MeshStandardMaterial> = {
    ink: new THREE.MeshStandardMaterial({ color: CINE_PALETTE_COLORS.ink.wood }),
    wood: new THREE.MeshStandardMaterial({ color: CINE_PALETTE_COLORS.wood.wood }),
    slate: new THREE.MeshStandardMaterial({ color: CINE_PALETTE_COLORS.slate.wood }),
  };
  const roofTile = new THREE.MeshStandardMaterial({ color: '#2E434A' });
  const stone = new THREE.MeshStandardMaterial({ color: '#6A7B7E' });
  const windowDark = new THREE.MeshStandardMaterial({ color: '#18282D' });
  const witheredLotus = new THREE.MeshStandardMaterial({ color: '#3B4742' });

  return {
    wall: wallByPalette.ink,
    wallByPalette,
    roofTile,
    oldWood: woodByPalette.ink,
    woodByPalette,
    stone,
    windowDark,
    witheredLotus,
    ready: Promise.resolve(),
    setWetness: () => {},
    dispose: () => {
      wallByPalette.ink.dispose();
      wallByPalette.wood.dispose();
      wallByPalette.slate.dispose();
      woodByPalette.ink.dispose();
      woodByPalette.wood.dispose();
      woodByPalette.slate.dispose();
      roofTile.dispose();
      stone.dispose();
      windowDark.dispose();
      witheredLotus.dispose();
    },
  };
}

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
      const v0 = vertIdx(c, r);
      const v1 = vertIdx(c, r + 1);
      const v2 = vertIdx(c + 1, r + 1);
      const v3 = vertIdx(c + 1, r);
      const vertIndices: [number, number, number, number] = [v0, v1, v2, v3];
      for (const vi of vertIndices) vertexToQuads[vi].push(id);
      const verts: [Vec2, Vec2, Vec2, Vec2] = [
        { ...vertices[v0] },
        { ...vertices[v1] },
        { ...vertices[v2] },
        { ...vertices[v3] },
      ];
      const edges: [QuadEdge, QuadEdge, QuadEdge, QuadEdge] = [
        { neighborId: c > 0 ? quadIdx(c - 1, r) : null, neighborEdgeIdx: c > 0 ? 2 : -1, vA: v0, vB: v1 },
        { neighborId: r < rows - 1 ? quadIdx(c, r + 1) : null, neighborEdgeIdx: r < rows - 1 ? 3 : -1, vA: v1, vB: v2 },
        { neighborId: c < cols - 1 ? quadIdx(c + 1, r) : null, neighborEdgeIdx: c < cols - 1 ? 0 : -1, vA: v2, vB: v3 },
        { neighborId: r > 0 ? quadIdx(c, r - 1) : null, neighborEdgeIdx: r > 0 ? 1 : -1, vA: v3, vB: v0 },
      ];
      const center: Vec2 = { x: (c + 0.5) * cellSize, z: (r + 0.5) * cellSize };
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
  return { vertices, quads, vertexToQuads, radius: Math.max(cols, rows) * cellSize * 0.5 };
}

function assertGeometryValid(group: THREE.Group): { meshes: number; badVerts: number; missingIdTag: number } {
  let meshes = 0;
  let badVerts = 0;
  let missingIdTag = 0;
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      meshes++;
      if (obj.userData.idCategory !== 'player_building' || !('massId' in obj.userData)) {
        missingIdTag++;
      }
      const pos = obj.geometry.getAttribute('position');
      if (pos) {
        for (let i = 0; i < pos.count * 3; i++) {
          if (!Number.isFinite(pos.array[i])) badVerts++;
        }
      }
    }
  });
  return { meshes, badVerts, missingIdTag };
}

const sharedMats = createHeadlessCineMaterials();

// 1) 470 格新演示岛实测
const demoGrid = createV2Grid(V2_DEFAULT_SEED);
const demoVoxels = createV2DemoIsland(demoGrid);
const demoSkeleton = evaluateSkeleton(demoGrid, demoVoxels, V2_DEFAULT_SEED, 1);
const t0 = performance.now();
const demoLook = buildCineLook(demoSkeleton, V2_DEFAULT_SEED, sharedMats);
const buildMs = performance.now() - t0;
const demoCheck = assertGeometryValid(demoLook.group);

const paletteUsage: Record<LegacyPaletteId, number> = { ink: 0, wood: 0, slate: 0 };
const wallMatMatched: Record<LegacyPaletteId, number> = { ink: 0, wood: 0, slate: 0 };
const woodMatMatched: Record<LegacyPaletteId, number> = { ink: 0, wood: 0, slate: 0 };
for (const m of demoSkeleton.masses) paletteUsage[toLegacyPaletteId(m.palette)]++;
demoLook.group.traverse((obj) => {
  if (obj instanceof THREE.Mesh) {
    for (const p of ['ink', 'wood', 'slate'] as const) {
      if (obj.material === sharedMats.wallByPalette[p]) wallMatMatched[p]++;
      if (obj.material === sharedMats.woodByPalette[p]) woodMatMatched[p]++;
    }
  }
});

console.log('=== 470-Quad Demo Island ===');
console.log(
  JSON.stringify(
    {
      gridQuads: demoGrid.quads.length,
      voxelCount: demoVoxels.size,
      buildMs: Number(buildMs.toFixed(2)),
      stats: demoLook.stats,
      check: demoCheck,
      paletteUsage,
      wallMatMatched,
      woodMatMatched,
      wallKinds: {
        exterior: demoSkeleton.walls.filter((w) => w.kind === 'exterior').length,
        party: demoSkeleton.walls.filter((w) => w.kind === 'party').length,
        horseHeadTop: demoSkeleton.walls.filter((w) => w.horseHeadTop).length,
        gable: demoSkeleton.walls.filter((w) => w.kind === 'gable').length,
      },
      openings: {
        none: demoSkeleton.walls.filter((w) => w.opening === 'none').length,
        window: demoSkeleton.walls.filter((w) => w.opening === 'window').length,
        door: demoSkeleton.walls.filter((w) => w.opening === 'door').length,
        shopfront: demoSkeleton.walls.filter((w) => w.opening === 'shopfront').length,
        backdoor: demoSkeleton.walls.filter((w) => w.opening === 'backdoor').length,
        balcony: demoSkeleton.walls.filter((w) => w.opening === 'balcony').length,
      },
      roofKinds: {
        gable: demoSkeleton.roofs.filter((r) => r.kind === 'gable').length,
        lean_to: demoSkeleton.roofs.filter((r) => r.kind === 'lean_to').length,
        courtyard: demoSkeleton.roofs.filter((r) => r.kind === 'courtyard').length,
        spire: demoSkeleton.roofs.filter((r) => r.kind === 'spire').length,
      },
      supportKinds: {
        corbel: demoSkeleton.supports.filter((s) => s.kind === 'corbel').length,
        stilt: demoSkeleton.supports.filter((s) => s.kind === 'stilt').length,
        arch_bridge: demoSkeleton.supports.filter((s) => s.kind === 'arch_bridge').length,
        street_arch: demoSkeleton.supports.filter((s) => s.kind === 'street_arch').length,
      },
      featureKinds: {
        dock: demoSkeleton.features.filter((f) => f.kind === 'dock').length,
        pavilion: demoSkeleton.features.filter((f) => f.kind === 'pavilion').length,
        tower: demoSkeleton.features.filter((f) => f.kind === 'tower').length,
        pond: demoSkeleton.features.filter((f) => f.kind === 'pond').length,
        courtyard_yard: demoSkeleton.features.filter((f) => f.kind === 'courtyard_yard').length,
        balcony: demoSkeleton.features.filter((f) => f.kind === 'balcony').length,
      },
    },
    null,
    2,
  ),
);
demoLook.dispose();

// 2) 全部 14 个标准构型（C01–C14）逐项验证
const REG = createRegularQuadGrid(8, 8);
const q = (c: number, r: number) => r * 8 + c;
const SEED = 20261206;

const cases: Array<{ id: string; name: string; build: () => VoxelGrid }> = [
  {
    id: 'C01',
    name: '单格台基 (R1)',
    build: () => {
      const v: VoxelGrid = new Map();
      setVoxel(REG, v, q(3, 3), 0, 'ink', 1);
      return v;
    },
  },
  {
    id: 'C02',
    name: '一排 5 格台基临水 (R1, R2 河埠头)',
    build: () => {
      const v: VoxelGrid = new Map();
      for (let c = 1; c <= 5; c++) setVoxel(REG, v, q(c, 3), 0, 'ink', c);
      return v;
    },
  },
  {
    id: 'C03',
    name: '台基上单格单层 (R15 临水开敞亭 + 攒尖顶)',
    build: () => {
      const v: VoxelGrid = new Map();
      setVoxel(REG, v, q(3, 3), 0, 'ink', 1);
      setVoxel(REG, v, q(3, 3), 1, 'wood', 2);
      return v;
    },
  },
  {
    id: 'C04',
    name: '一排 4 格同色单层 (R3/R4/R9 双坡瓦垄/R10 山墙)',
    build: () => {
      const v: VoxelGrid = new Map();
      for (let c = 2; c <= 5; c++) {
        setVoxel(REG, v, q(c, 3), 0, 'ink', c);
        setVoxel(REG, v, q(c, 3), 1, 'ink', c + 10);
      }
      return v;
    },
  },
  {
    id: 'C05',
    name: '一排 4 格两两异色 (R5 分户墙 + 三叠马头墙)',
    build: () => {
      const v: VoxelGrid = new Map();
      for (let c = 2; c <= 5; c++) {
        const pal: PaletteId = c <= 3 ? 'ink' : 'slate';
        setVoxel(REG, v, q(c, 3), 0, pal, c);
        setVoxel(REG, v, q(c, 3), 1, pal, c + 10);
      }
      return v;
    },
  },
  {
    id: 'C06',
    name: 'L 形 5 格同色 (R9 连续轮廓 + 起翘檐角)',
    build: () => {
      const v: VoxelGrid = new Map();
      const coords = [[2, 2], [3, 2], [4, 2], [2, 3], [2, 4]];
      coords.forEach(([c, r], i) => {
        setVoxel(REG, v, q(c, r), 0, 'ink', i + 1);
        setVoxel(REG, v, q(c, r), 1, 'ink', i + 10);
      });
      return v;
    },
  },
  {
    id: 'C07',
    name: '3x3 同色 (R11 四面内坡天井)',
    build: () => {
      const v: VoxelGrid = new Map();
      let t = 1;
      for (let r = 2; r <= 4; r++) {
        for (let c = 2; c <= 4; c++) {
          setVoxel(REG, v, q(c, r), 0, 'ink', t++);
          setVoxel(REG, v, q(c, r), 1, 'ink', t++);
        }
      }
      return v;
    },
  },
  {
    id: 'C08',
    name: '2 层长屋上层缩进 (R9 单坡披檐 lean_to)',
    build: () => {
      const v: VoxelGrid = new Map();
      let t = 1;
      for (let c = 2; c <= 5; c++) {
        setVoxel(REG, v, q(c, 3), 0, 'wood', t++);
        setVoxel(REG, v, q(c, 3), 1, 'wood', t++);
        if (c >= 3 && c <= 4) setVoxel(REG, v, q(c, 3), 2, 'wood', t++);
      }
      return v;
    },
  },
  {
    id: 'C09',
    name: '二层向水面挑出一格 (R12 挑楼斜撑 corbel)',
    build: () => {
      const v: VoxelGrid = new Map();
      setVoxel(REG, v, q(3, 3), 0, 'ink', 1);
      setVoxel(REG, v, q(3, 3), 1, 'ink', 2);
      setVoxel(REG, v, q(3, 3), 2, 'ink', 3);
      setVoxel(REG, v, q(4, 3), 2, 'ink', 4);
      return v;
    },
  },
  {
    id: 'C10',
    name: '两栋隔水/隔街二层相连 (R13 石拱廊桥 arch_bridge + 过街楼 street_arch)',
    build: () => {
      const v: VoxelGrid = new Map();
      // 跨水石拱廊桥
      for (const c of [1, 3]) {
        setVoxel(REG, v, q(c, 2), 0, 'ink', c);
        setVoxel(REG, v, q(c, 2), 1, 'ink', c + 10);
        setVoxel(REG, v, q(c, 2), 2, 'ink', c + 20);
      }
      setVoxel(REG, v, q(2, 2), 2, 'ink', 30);
      // 过街楼石拱
      for (const c of [1, 2, 3]) setVoxel(REG, v, q(c, 5), 0, 'slate', c + 40);
      for (const c of [1, 3]) {
        setVoxel(REG, v, q(c, 5), 1, 'slate', c + 50);
        setVoxel(REG, v, q(c, 5), 2, 'slate', c + 60);
      }
      setVoxel(REG, v, q(2, 5), 2, 'slate', 70);
      return v;
    },
  },
  {
    id: 'C11',
    name: '悬空孤立体素 (R14 落水/落台吊脚柱 stilt)',
    build: () => {
      const v: VoxelGrid = new Map();
      setVoxel(REG, v, q(3, 3), 2, 'wood', 1);
      return v;
    },
  },
  {
    id: 'C12',
    name: '单格 4 层 (R16 多层阁楼挑檐 tower + 顶层攒尖 spire)',
    build: () => {
      const v: VoxelGrid = new Map();
      setVoxel(REG, v, q(3, 3), 0, 'slate', 1);
      for (let y = 1; y <= 4; y++) setVoxel(REG, v, q(3, 3), y, 'slate', y + 1);
      return v;
    },
  },
  {
    id: 'C13',
    name: '四面围合一格水 + 天井院 (R17 冬末残荷 pond + R18 天井铺地 courtyard_yard)',
    build: () => {
      const v: VoxelGrid = new Map();
      let t = 1;
      // pond at (2, 3)
      for (const [c, r] of [[1, 3], [3, 3], [2, 2], [2, 4]]) {
        setVoxel(REG, v, q(c, r), 0, 'ink', t++);
      }
      // courtyard_yard at (5, 3)
      setVoxel(REG, v, q(5, 3), 0, 'ink', t++);
      for (const [c, r] of [[4, 3], [6, 3], [5, 2], [5, 4]]) {
        setVoxel(REG, v, q(c, r), 0, 'ink', t++);
        setVoxel(REG, v, q(c, r), 1, 'ink', t++);
      }
      return v;
    },
  },
  {
    id: 'C14',
    name: '沿河街屋 6 格 2 层 (R6/R7/R8 全 6 种开洞 + R19 烟囱)',
    build: () => {
      const v: VoxelGrid = new Map();
      let t = 1;
      for (let c = 1; c <= 6; c++) {
        setVoxel(REG, v, q(c, 2), 0, 'ink', t++);
        setVoxel(REG, v, q(c, 3), 0, 'ink', t++);
        setVoxel(REG, v, q(c, 2), 1, 'ink', t++);
        setVoxel(REG, v, q(c, 2), 2, 'ink', t++);
      }
      return v;
    },
  },
];

console.log('\n=== C01-C14 Coverage ===');
for (const tc of cases) {
  const sk = evaluateSkeleton(REG, tc.build(), SEED, 1);
  const res = buildCineLook(sk, SEED, sharedMats);
  const chk = assertGeometryValid(res.group);
  if (chk.badVerts > 0 || chk.missingIdTag > 0 || res.stats.triangles === 0) {
    throw new Error(`Case ${tc.id} failed validation: ${JSON.stringify({ chk, stats: res.stats })}`);
  }
  console.log(
    `${tc.id} | ${tc.name} | meshes=${chk.meshes} | tris=${res.stats.triangles} | ribs=${res.stats.tileRibCount} | walls=${sk.walls.length} | roofs=${sk.roofs.length} | supports=${sk.supports.length} | features=${sk.features.length}`,
  );
  res.dispose();
}

sharedMats.dispose();
console.log('\nALL CHECKS PASSED');
