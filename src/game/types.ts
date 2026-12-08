/** docs/06 第 3.3 节：12 套江南建筑套色（墙 / 瓦 / 木联动） */
export type CanonicalPaletteId =
  | 'fen'
  | 'zhu'
  | 'qing'
  | 'lv'
  | 'xiang'
  | 'huang'
  | 'hong'
  | 'mu'
  | 'zhuan'
  | 'yan'
  | 'hua'
  | 'mo';

/** 兼容旧存档与历史测试的 3 个旧编号（ink->fen, slate->zhuan, wood->mu） */
export type LegacyPaletteId = 'ink' | 'wood' | 'slate';

export type PaletteId = CanonicalPaletteId | LegacyPaletteId;

export const CANONICAL_PALETTE_IDS: readonly CanonicalPaletteId[] = [
  'fen',
  'zhu',
  'qing',
  'lv',
  'xiang',
  'huang',
  'hong',
  'mu',
  'zhuan',
  'yan',
  'hua',
  'mo',
] as const;

export const DEFAULT_PALETTE_ID: CanonicalPaletteId = 'zhu';

export function normalizePaletteId(id: PaletteId | undefined): CanonicalPaletteId {
  if (!id || id === 'ink') return 'fen';
  if (id === 'slate') return 'zhuan';
  if (id === 'wood') return 'mu';
  return id;
}

/** 实景外观兼容映射：将 12 套色就近映射到原有 3 套实景材质（docs/05 第 5.1 节） */
export function toLegacyPaletteId(id: PaletteId | undefined): LegacyPaletteId {
  const c = normalizePaletteId(id);
  if (c === 'mu' || c === 'xiang' || c === 'huang' || c === 'hong' || c === 'yan') return 'wood';
  if (c === 'zhuan' || c === 'hua' || c === 'mo' || c === 'qing' || c === 'lv') return 'slate';
  return 'ink';
}

export type AtmosphereMode = 'rain' | 'lantern';

export type ToolMode = 'build' | 'demolish';

export type WonderId = 'bridge' | 'courtyard' | 'pagoda' | 'pavilion';

export interface Vec2 {
  x: number;
  z: number;
}

export interface QuadEdge {
  /** Neighboring quad ID across this edge, or null if on outer basin perimeter */
  neighborId: number | null;
  /** Which edge index (0..3) of the neighbor connects back to this quad */
  neighborEdgeIdx: number;
  /** Vertex indices in the shared grid vertex table */
  vA: number;
  vB: number;
}

export interface QuadCell {
  id: number;
  /** 4 vertex indices in CCW order in XZ plane */
  vertIndices: [number, number, number, number];
  /** 4 world (x, z) corners in CCW order */
  verts: [Vec2, Vec2, Vec2, Vec2];
  /** 4 edges corresponding to (v0->v1, v1->v2, v2->v3, v3->v0) */
  edges: [QuadEdge, QuadEdge, QuadEdge, QuadEdge];
  /** Centroid of the quad */
  center: Vec2;
  /** Distance from world origin */
  distFromOrigin: number;
  /** Approximate polygon area */
  area: number;
}

export interface IrregularQuadGrid {
  vertices: Vec2[];
  quads: QuadCell[];
  /** For each vertex index, list of quad IDs touching that vertex */
  vertexToQuads: number[][];
  radius: number;
}

export interface QuadVoxelCoord {
  quadId: number;
  y: number;
}

export interface VoxelData {
  quadId: number;
  y: number;
  palette: PaletteId;
  placedAt: number;
}

export type CellRole = 'residence' | 'bridge' | 'pagoda' | 'pavilion';

export type SupportMode = 'solid' | 'corbel' | 'stilt';

export interface EvaluatedCell {
  key: string;
  voxel: VoxelData;
  quad: QuadCell;
  role: CellRole;
  hasRoof: boolean;
  isGround: boolean;
  /** Physical structural support for elevated cells (!below): solid ground/wall, diagonal corbel bracket, or tall water stilts */
  supportMode: SupportMode;
  /** For each edge 0..3: true if the neighbor quad has a solid block at y-1 that diagonal corbel brackets can anchor into */
  corbelEdges: [boolean, boolean, boolean, boolean];
  /** For stilt cells: how many vertical layers to drop down to reach either a lower roof or the water surface */
  stiltDropLayers: number;
  /** True if stilt posts reach all the way down into open water (triggering waterline foam ripple rings!) */
  stiltReachesWater: boolean;
  /** For each edge 0..3: true if adjacent quad at same layer y is occupied */
  connected: [boolean, boolean, boolean, boolean];
  /** For each edge 0..3: true if adjacent quad at y+1 is occupied */
  upperConnected: [boolean, boolean, boolean, boolean];
  /** Soft topological AO per corner 0..3 at bottom (floor) and top (ceiling), range 0.55..1.0 */
  bottomCornerAo: [number, number, number, number];
  topCornerAo: [number, number, number, number];
  /** Subtle deterministic handmade ceramic/plaster tint jitter (-1..1) */
  tintJitter: number;
  /** Preferred roof ridge pair: 0 means ridge runs along edge 0/2 direction, 1 along edge 1/3 */
  ridgePair: 0 | 1;
  /** Bridge span pair when role === 'bridge' (0: connects edge 0 & 2; 1: connects edge 1 & 3) */
  bridgeSpanPair?: 0 | 1;
  /** Neighboring empty water quad ID for mooring the black-awning boat when role === 'pavilion' */
  boatAnchor?: { x: number; z: number; yaw: number };
}

export interface CourtyardSpot {
  key: string;
  quad: QuadCell;
}

export interface LanternStringProp {
  key: string;
  from: { x: number; y: number; z: number };
  to: { x: number; y: number; z: number };
}

export interface WillowProp {
  key: string;
  x: number;
  y: number;
  z: number;
  leanX: number;
  leanZ: number;
  seed: number;
}

export interface ChimneySpot {
  key: string;
  x: number;
  y: number;
  z: number;
}

export interface TopologyResult {
  cells: EvaluatedCell[];
  courtyards: CourtyardSpot[];
  lanternStrings: LanternStringProp[];
  willows: WillowProp[];
  chimneys: ChimneySpot[];
  activeWonders: Set<WonderId>;
}

export interface WonderMeta {
  id: WonderId;
  title: string;
  sealText: string;
  subtitle: string;
  hint: string;
}

export interface PaletteSpec {
  id: PaletteId;
  name: string;
  archetype?: string;
  roofStyle?: 'swept' | 'gable' | 'hip' | 'awning';
  wall: string;
  roofPrimary: string;
  roofSecondary: string;
  wood: string;
  stone: string;
  swatchColors: [string, string] | [string, string, string];
  /** 表面细节线类别：fen 粉墙平涂 / zhuan 青砖错缝 / mu 木板竖缝 */
  wallPattern?: 'fen' | 'zhuan' | 'mu';
  /** 红墙套色开启泥金门钉/匾额点缀 */
  goldAccent?: boolean;
}

export const WONDER_CATALOG: WonderMeta[] = [
  {
    id: 'bridge',
    title: '烟雨断桥',
    sealText: '断桥',
    subtitle: '青石圆拱 · 镂空栏杆',
    hint: '于二层悬空跨水，令相对两岸紧邻建筑',
  },
  {
    id: 'courtyard',
    title: '曲径通幽',
    sealText: '通幽',
    subtitle: '荷叶莲华 · 锦鲤游弋',
    hint: '令一格空水面被四邻一层建筑完全围合',
  },
  {
    id: 'pagoda',
    title: '摘星楼',
    sealText: '摘星',
    subtitle: '重檐翘角 · 悬灯摇曳',
    hint: '于同一处连续垂直堆叠至四层及以上',
  },
  {
    id: 'pavilion',
    title: '湖心亭',
    sealText: '湖心',
    subtitle: '攒尖凉亭 · 乌篷轻舟',
    hint: '在水面孤立放置单层单格，四周与上方皆留空',
  },
];

const CANONICAL_SPECS: Record<CanonicalPaletteId, PaletteSpec> = {
  fen: {
    id: 'fen',
    name: '粉墙黛瓦',
    archetype: '民居',
    roofStyle: 'swept',
    wall: '#EEE9DC',
    roofPrimary: '#33444E',
    roofSecondary: '#26343D',
    wood: '#5C4638',
    stone: '#8E9A98',
    swatchColors: ['#EEE9DC', '#33444E', '#5C4638'],
    wallPattern: 'fen',
  },
  zhu: {
    id: 'zhu',
    name: '粉墙朱栏',
    archetype: '临水酒楼',
    roofStyle: 'swept',
    wall: '#EEE9DC',
    roofPrimary: '#33444E',
    roofSecondary: '#26343D',
    wood: '#C2452F',
    stone: '#8E9A98',
    swatchColors: ['#EEE9DC', '#33444E', '#C2452F'],
    wallPattern: 'fen',
  },
  qing: {
    id: 'qing',
    name: '青瓦朱楹',
    archetype: '楼阁',
    roofStyle: 'hip',
    wall: '#EEE9DC',
    roofPrimary: '#3C6E9A',
    roofSecondary: '#2D557A',
    wood: '#C2452F',
    stone: '#8E9A98',
    swatchColors: ['#EEE9DC', '#3C6E9A', '#C2452F'],
    wallPattern: 'fen',
  },
  lv: {
    id: 'lv',
    name: '绿瓦朱楹',
    archetype: '亭榭',
    roofStyle: 'swept',
    wall: '#EEE9DC',
    roofPrimary: '#5E9E8A',
    roofSecondary: '#477C6C',
    wood: '#C2452F',
    stone: '#8E9A98',
    swatchColors: ['#EEE9DC', '#5E9E8A', '#C2452F'],
    wallPattern: 'fen',
  },
  xiang: {
    id: 'xiang',
    name: '缃壁',
    archetype: '书院',
    roofStyle: 'gable',
    wall: '#E3C98B',
    roofPrimary: '#33444E',
    roofSecondary: '#26343D',
    wood: '#A8623C',
    stone: '#8E9A98',
    swatchColors: ['#E3C98B', '#33444E', '#A8623C'],
    wallPattern: 'fen',
  },
  huang: {
    id: 'huang',
    name: '黄墙',
    archetype: '寺院',
    roofStyle: 'hip',
    wall: '#D8A440',
    roofPrimary: '#33444E',
    roofSecondary: '#26343D',
    wood: '#5C4638',
    stone: '#8E9A98',
    swatchColors: ['#D8A440', '#33444E', '#5C4638'],
    wallPattern: 'fen',
  },
  hong: {
    id: 'hong',
    name: '红墙',
    archetype: '祠庙',
    roofStyle: 'gable',
    wall: '#C2452F',
    roofPrimary: '#33444E',
    roofSecondary: '#26343D',
    wood: '#5C4638',
    stone: '#8E9A98',
    swatchColors: ['#C2452F', '#33444E', '#C9A24B'],
    wallPattern: 'fen',
    goldAccent: true,
  },
  mu: {
    id: 'mu',
    name: '木楼',
    archetype: '木构店铺',
    roofStyle: 'awning',
    wall: '#A8623C',
    roofPrimary: '#33444E',
    roofSecondary: '#26343D',
    wood: '#5C4638',
    stone: '#8E9A98',
    swatchColors: ['#A8623C', '#33444E', '#5C4638'],
    wallPattern: 'mu',
  },
  zhuan: {
    id: 'zhuan',
    name: '青砖',
    archetype: '砖墙宅院',
    roofStyle: 'hip',
    wall: '#8E9A98',
    roofPrimary: '#33444E',
    roofSecondary: '#26343D',
    wood: '#5C4638',
    stone: '#8E9A98',
    swatchColors: ['#8E9A98', '#33444E', '#5C4638'],
    wallPattern: 'zhuan',
  },
  yan: {
    id: 'yan',
    name: '胭脂',
    archetype: '戏楼',
    roofStyle: 'swept',
    wall: '#B5475C',
    roofPrimary: '#3C6E9A',
    roofSecondary: '#2D557A',
    wood: '#EEE9DC',
    stone: '#8E9A98',
    swatchColors: ['#B5475C', '#3C6E9A', '#EEE9DC'],
    wallPattern: 'fen',
  },
  hua: {
    id: 'hua',
    name: '花青',
    archetype: '染坊',
    roofStyle: 'awning',
    wall: '#2F4A62',
    roofPrimary: '#8E9A98',
    roofSecondary: '#707D7B',
    wood: '#EEE9DC',
    stone: '#8E9A98',
    swatchColors: ['#2F4A62', '#8E9A98', '#EEE9DC'],
    wallPattern: 'fen',
  },
  mo: {
    id: 'mo',
    name: '墨',
    archetype: '当铺药铺',
    roofStyle: 'gable',
    wall: '#2B3338',
    roofPrimary: '#8E9A98',
    roofSecondary: '#707D7B',
    wood: '#C2452F',
    stone: '#8E9A98',
    swatchColors: ['#2B3338', '#8E9A98', '#C2452F'],
    wallPattern: 'zhuan',
  },
};

export const PALETTE_CATALOG: Record<PaletteId, PaletteSpec> = {
  ...CANONICAL_SPECS,
  ink: { ...CANONICAL_SPECS.fen, id: 'ink' },
  wood: { ...CANONICAL_SPECS.mu, id: 'wood' },
  slate: { ...CANONICAL_SPECS.zhuan, id: 'slate' },
};
