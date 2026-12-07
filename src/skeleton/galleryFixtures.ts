import { coordKey, type VoxelGrid } from '../game/gridLogic';
import type { IrregularQuadGrid, PaletteId, QuadCell, Vec2 } from '../game/types';

export interface GalleryFixture {
  id: string;
  group: 'C' | 'J';
  title: string;
  grid: IrregularQuadGrid;
  voxels: VoxelGrid;
  seed: number;
}

/**
 * 构建规则 cols x rows 水盆格网（纯数据，零 three 依赖），保证 32 个标准图鉴构型拓扑确定、坐标对称。
 */
export function createRectQuadGrid(cols = 7, rows = 7, cellSize = 1.04): IrregularQuadGrid {
  const startX = -((cols - 1) * cellSize) / 2;
  const startZ = -((rows - 1) * cellSize) / 2;

  const vertices: Vec2[] = [];
  const vertexToQuads: number[][] = [];
  const vIdx = (vc: number, vr: number) => vr * (cols + 1) + vc;

  for (let vr = 0; vr <= rows; vr++) {
    for (let vc = 0; vc <= cols; vc++) {
      vertices.push({
        x: startX - cellSize / 2 + vc * cellSize,
        z: startZ - cellSize / 2 + vr * cellSize,
      });
      vertexToQuads.push([]);
    }
  }

  const quads: QuadCell[] = [];
  const idAt = (c: number, r: number) => r * cols + c;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const id = idAt(c, r);
      const cx = startX + c * cellSize;
      const cz = startZ + r * cellSize;
      const v0 = vIdx(c, r + 1);
      const v1 = vIdx(c + 1, r + 1);
      const v2 = vIdx(c + 1, r);
      const v3 = vIdx(c, r);
      const vertIndices: [number, number, number, number] = [v0, v1, v2, v3];
      for (const vi of vertIndices) vertexToQuads[vi].push(id);
      quads.push({
        id,
        vertIndices,
        verts: [vertices[v0], vertices[v1], vertices[v2], vertices[v3]],
        center: { x: cx, z: cz },
        distFromOrigin: Math.hypot(cx, cz),
        area: cellSize * cellSize,
        edges: [
          { neighborId: r + 1 < rows ? idAt(c, r + 1) : null, neighborEdgeIdx: 2, vA: v0, vB: v1 },
          { neighborId: c + 1 < cols ? idAt(c + 1, r) : null, neighborEdgeIdx: 3, vA: v1, vB: v2 },
          { neighborId: r - 1 >= 0 ? idAt(c, r - 1) : null, neighborEdgeIdx: 0, vA: v2, vB: v3 },
          { neighborId: c - 1 >= 0 ? idAt(c - 1, r) : null, neighborEdgeIdx: 1, vA: v3, vB: v0 },
        ],
      });
    }
  }

  return {
    vertices,
    quads,
    vertexToQuads,
    radius: (Math.max(cols, rows) * cellSize) * 0.55,
  };
}

function makeFixture(
  id: string,
  group: 'C' | 'J',
  title: string,
  cols: number,
  rows: number,
  build: (put: (c: number, r: number, y: number, palette?: PaletteId) => void) => void,
  seed = 20261207,
): GalleryFixture {
  const grid = createRectQuadGrid(cols, rows, 1.04);
  const voxels: VoxelGrid = new Map();
  let placed = 1;
  const put = (c: number, r: number, y: number, palette: PaletteId = 'ink') => {
    const qid = r * cols + c;
    voxels.set(coordKey(qid, y), { quadId: qid, y, palette, placedAt: placed++ });
  };
  build(put);
  return { id, group, title, grid, voxels, seed };
}

/**
 * 全部 32 个标准构型（C01–C14 见 docs/03 第 7 节；J01–J18 见 docs/06 第 4.7 节）
 */
export const GALLERY_FIXTURE_IDS: readonly string[] = [
  'C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C09', 'C10', 'C11', 'C12', 'C13', 'C14',
  'J01', 'J02', 'J03', 'J04', 'J05', 'J06', 'J07', 'J08', 'J09', 'J10', 'J11', 'J12', 'J13', 'J14', 'J15', 'J16', 'J17', 'J18',
] as const;

export function buildAllGalleryFixtures(): GalleryFixture[] {
  return [
    // ======================== C01 – C14（结构规则图鉴） ========================
    makeFixture('C01', 'C', '单格台基 (R1)', 5, 5, (put) => {
      put(2, 2, 0);
    }),
    makeFixture('C02', 'C', '一排 5 格台基临水 (R1, R2)', 7, 5, (put) => {
      for (let c = 1; c <= 5; c++) put(c, 2, 0);
    }),
    makeFixture('C03', 'C', '台基上单格单层亭 (R15)', 5, 5, (put) => {
      put(2, 2, 0);
      put(2, 2, 1);
    }),
    makeFixture('C04', 'C', '一排 4 格同色单层长屋 (R3/R4/R9/R10)', 7, 5, (put) => {
      for (let c = 1; c <= 4; c++) {
        put(c, 2, 0);
        put(c, 2, 1, 'ink');
      }
    }),
    makeFixture('C05', 'C', '一排 4 格两两异色马头墙 (R5)', 7, 5, (put) => {
      for (let c = 1; c <= 4; c++) {
        put(c, 2, 0);
        put(c, 2, 1, c <= 2 ? 'ink' : 'wood');
      }
    }),
    makeFixture('C06', 'C', 'L 形 5 格同色 (R9 屋脊转折)', 6, 6, (put) => {
      const cells: Array<[number, number]> = [[1, 2], [2, 2], [3, 2], [3, 3], [3, 4]];
      for (const [c, r] of cells) {
        put(c, r, 0);
        put(c, r, 1, 'ink');
      }
    }),
    makeFixture('C07', 'C', '3x3 同色合院天井 (R11)', 7, 7, (put) => {
      for (let r = 2; r <= 4; r++) {
        for (let c = 2; c <= 4; c++) {
          put(c, r, 0);
          put(c, r, 1, 'ink');
        }
      }
    }),
    makeFixture('C08', 'C', '2 层长屋上层缩进一格披檐 (R9)', 7, 5, (put) => {
      for (let c = 1; c <= 4; c++) {
        put(c, 2, 0);
        put(c, 2, 1, 'ink');
        if (c >= 2 && c <= 3) put(c, 2, 2, 'ink');
      }
    }),
    makeFixture('C09', 'C', '二层向水面挑出一格 (R12)', 6, 6, (put) => {
      for (let c = 2; c <= 3; c++) {
        put(c, 2, 0);
        put(c, 2, 1, 'ink');
        put(c, 2, 2, 'ink');
      }
      put(2, 3, 2, 'ink');
    }),
    makeFixture('C10', 'C', '两栋隔水二层相连石拱廊桥 (R13)', 7, 5, (put) => {
      for (const c of [1, 2, 4, 5]) {
        put(c, 2, 0);
        put(c, 2, 1, 'ink');
        put(c, 2, 2, 'ink');
      }
      put(3, 2, 2, 'ink');
    }),
    makeFixture('C11', 'C', '悬空孤立体素吊脚 (R14)', 5, 5, (put) => {
      put(2, 2, 2, 'wood');
    }),
    makeFixture('C12', 'C', '单格 4 层阁楼 (R16)', 5, 5, (put) => {
      put(2, 2, 0);
      for (let y = 1; y <= 4; y++) put(2, 2, y, 'ink');
    }),
    makeFixture('C13', 'C', '四面围合一格水 (R17)', 5, 5, (put) => {
      const ring: Array<[number, number]> = [[2, 1], [3, 2], [2, 3], [1, 2]];
      for (const [c, r] of ring) {
        put(c, r, 0);
        put(c, r, 1, 'ink');
      }
    }),
    makeFixture('C14', 'C', '沿河街屋 2 格宽台基 + 6 格 2 层 (R6/R7/R8/R19)', 8, 5, (put) => {
      for (let c = 1; c <= 6; c++) {
        put(c, 1, 0);
        put(c, 2, 0);
        put(c, 1, 1, 'ink');
        put(c, 1, 2, 'ink');
      }
    }),

    // ======================== J01 – J18（接缝图鉴，docs/06 第 4.7 节） ========================
    makeFixture('J01', 'J', 'L 形二层内凹一格一层 (P4 露台/T7/T8)', 6, 6, (put) => {
      const tall: Array<[number, number]> = [[2, 2], [3, 2], [2, 3]];
      for (const [c, r] of tall) {
        put(c, r, 0);
        put(c, r, 1, 'ink');
        put(c, r, 2, 'ink');
      }
      put(3, 3, 0);
      put(3, 3, 1, 'ink');
    }),
    makeFixture('J02', 'J', '二层长屋旁贴一排一层 (P5 披檐/T3)', 7, 6, (put) => {
      for (let c = 1; c <= 4; c++) {
        put(c, 2, 0);
        put(c, 2, 1, 'ink');
        put(c, 2, 2, 'ink');
        put(c, 3, 0);
        put(c, 3, 1, 'ink');
      }
    }),
    makeFixture('J03', 'J', '三层楼两侧阶梯贴二层与一层 (T3/T2)', 7, 5, (put) => {
      for (let c = 2; c <= 4; c++) put(c, 2, 0);
      put(2, 2, 1, 'ink');
      put(2, 2, 2, 'ink');
      put(3, 2, 1, 'ink');
      put(3, 2, 2, 'ink');
      put(3, 2, 3, 'ink');
      put(4, 2, 1, 'ink');
    }),
    makeFixture('J04', 'J', '同套色上下三层齐平 (W1)', 6, 5, (put) => {
      for (let c = 2; c <= 3; c++) {
        put(c, 2, 0);
        for (let y = 1; y <= 3; y++) put(c, 2, y, 'ink');
      }
    }),
    makeFixture('J05', 'J', '下两层 fen 上一层 qing 齐平 (W2 腰檐)', 6, 5, (put) => {
      for (let c = 2; c <= 3; c++) {
        put(c, 2, 0);
        put(c, 2, 1, 'ink');
        put(c, 2, 2, 'ink');
        put(c, 2, 3, 'slate');
      }
    }),
    makeFixture('J06', 'J', '下层 zhuan 上层 mu 且向一侧多出一格 (W2/W3)', 6, 6, (put) => {
      for (let c = 2; c <= 3; c++) {
        put(c, 2, 0);
        put(c, 2, 1, 'slate');
        put(c, 2, 2, 'wood');
      }
      put(2, 3, 2, 'wood');
    }),
    makeFixture('J07', 'J', '两栋不同套色二层楼并排 (T4 马头墙)', 7, 5, (put) => {
      for (let c = 1; c <= 4; c++) {
        put(c, 2, 0);
        const p: PaletteId = c <= 2 ? 'ink' : 'wood';
        put(c, 2, 1, p);
        put(c, 2, 2, p);
      }
    }),
    makeFixture('J08', 'J', '不同套色二层与三层并排 (T5)', 7, 5, (put) => {
      for (let c = 1; c <= 4; c++) {
        put(c, 2, 0);
        const p: PaletteId = c <= 2 ? 'ink' : 'slate';
        put(c, 2, 1, p);
        put(c, 2, 2, p);
        if (c >= 3) put(c, 2, 3, p);
      }
    }),
    makeFixture('J09', 'J', '两栋一层房子只在一个角点相触 (V5 窄缝)', 6, 6, (put) => {
      put(2, 2, 0);
      put(2, 2, 1, 'ink');
      put(3, 3, 0);
      put(3, 3, 1, 'wood');
    }),
    makeFixture('J10', 'J', '两栋不同高度房子只在一个角点相触 (V5 异高)', 6, 6, (put) => {
      put(2, 2, 0);
      put(2, 2, 1, 'ink');
      put(2, 2, 2, 'ink');
      put(3, 3, 0);
      put(3, 3, 1, 'wood');
      put(3, 3, 2, 'wood');
      put(3, 3, 3, 'wood');
    }),
    makeFixture('J11', 'J', '十字形 5 格同套色 (V2/V3/V7 天沟)', 7, 7, (put) => {
      const cross: Array<[number, number]> = [[3, 3], [2, 3], [4, 3], [3, 2], [3, 4]];
      for (const [c, r] of cross) {
        put(c, r, 0);
        put(c, r, 1, 'ink');
      }
    }),
    makeFixture('J12', 'J', '回字形 8 格中间空一格水 (内外转角)', 7, 7, (put) => {
      for (let r = 2; r <= 4; r++) {
        for (let c = 2; c <= 4; c++) {
          if (c === 3 && r === 3) continue;
          put(c, r, 0);
          put(c, r, 1, 'ink');
        }
      }
    }),
    makeFixture('J13', 'J', '单格屋面夹在两栋高楼之间 (P7 非露台)', 7, 5, (put) => {
      for (let c = 2; c <= 4; c++) put(c, 2, 0);
      put(2, 2, 1, 'ink');
      put(2, 2, 2, 'ink');
      put(3, 2, 1, 'ink');
      put(4, 2, 1, 'ink');
      put(4, 2, 2, 'ink');
    }),
    makeFixture('J14', 'J', '二层悬挑一格且上方再叠一层 (W3/柱对齐)', 6, 6, (put) => {
      put(2, 2, 0);
      put(2, 2, 1, 'ink');
      put(2, 2, 2, 'ink');
      put(2, 2, 3, 'ink');
      put(3, 2, 2, 'ink');
      put(3, 2, 3, 'ink');
    }),
    makeFixture('J15', 'J', '临水一层长屋紧贴水面无外沿 (W8)', 7, 5, (put) => {
      for (let c = 1; c <= 4; c++) {
        put(c, 2, 0);
        put(c, 2, 1, 'ink');
      }
    }),
    makeFixture('J16', 'J', '高差一层露台与台基相邻 (L2 楼梯)', 7, 6, (put) => {
      // L 形二层围合出 (3,3) 露台，(4,3) 为空台基
      for (const [c, r] of [[2, 2], [3, 2], [2, 3]] as Array<[number, number]>) {
        put(c, r, 0);
        put(c, r, 1, 'ink');
        put(c, r, 2, 'ink');
      }
      put(3, 3, 0);
      put(3, 3, 1, 'ink');
      put(4, 3, 0);
    }),
    makeFixture('J17', 'J', '3x3 二层合院一角加高到四层 (P6+P2)', 7, 7, (put) => {
      for (let r = 2; r <= 4; r++) {
        for (let c = 2; c <= 4; c++) {
          put(c, r, 0);
          put(c, r, 1, 'ink');
          put(c, r, 2, 'ink');
        }
      }
      put(4, 2, 3, 'slate');
      put(4, 2, 4, 'slate');
    }),
    makeFixture('J18', 'J', '随机错落 12 格 4 高度 3 套色综合', 7, 7, (put) => {
      const layout: Array<[number, number, number, PaletteId]> = [
        [2, 2, 2, 'ink'], [3, 2, 3, 'ink'], [4, 2, 4, 'slate'], [5, 2, 1, 'wood'],
        [2, 3, 1, 'ink'], [3, 3, 2, 'wood'], [4, 3, 2, 'slate'], [5, 3, 2, 'wood'],
        [2, 4, 1, 'wood'], [3, 4, 1, 'ink'], [4, 4, 3, 'slate'], [1, 3, 2, 'ink'],
      ];
      for (const [c, r, h, p] of layout) {
        put(c, r, 0, p);
        for (let y = 1; y <= h; y++) put(c, r, y, p);
      }
    }),
  ];
}

export function getGalleryFixtureById(id: string): GalleryFixture | undefined {
  return buildAllGalleryFixtures().find((f) => f.id === id);
}
