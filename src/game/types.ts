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

export type ToolMode = 'build' | 'demolish' | 'garden' | 'path' | 'decorate';

export type GardenKind = 'bamboo' | 'flowerbed' | 'lotus';

export const GARDEN_KINDS: readonly GardenKind[] = ['bamboo', 'flowerbed', 'lotus'] as const;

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
  /** 造园笔刷「植」：在台基上种竹林、花圃或荷塘（仅 y === 0 生效） */
  garden?: GardenKind;
  /** 青石小径工具：在台基顶面铺设青石板小径与衔接石阶（仅 y === 0 生效） */
  path?: boolean;
  /** 点击换装饰：每格变体索引（0..3），切换门窗花箱/竹帘/灯笼与小物样式 */
  variant?: number;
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
    wall: '#EFE9DA',
    roofPrimary: '#3B464D',
    roofSecondary: '#2C363C',
    wood: '#5E483A',
    stone: '#8F9994',
    swatchColors: ['#EFE9DA', '#3B464D', '#5E483A'],
    wallPattern: 'fen',
  },
  zhu: {
    id: 'zhu',
    name: '粉墙朱栏',
    archetype: '临水酒楼',
    roofStyle: 'swept',
    wall: '#EFE9DA',
    roofPrimary: '#3B464D',
    roofSecondary: '#2C363C',
    wood: '#AD4A38',
    stone: '#8F9994',
    swatchColors: ['#EFE9DA', '#3B464D', '#AD4A38'],
    wallPattern: 'fen',
  },
  qing: {
    id: 'qing',
    name: '青瓦朱楹',
    archetype: '楼阁',
    roofStyle: 'hip',
    wall: '#EFE9DA',
    roofPrimary: '#4E6E80',
    roofSecondary: '#3C5665',
    wood: '#AD4A38',
    stone: '#8F9994',
    swatchColors: ['#EFE9DA', '#4E6E80', '#AD4A38'],
    wallPattern: 'fen',
  },
  lv: {
    id: 'lv',
    name: '绿瓦朱楹',
    archetype: '亭榭',
    roofStyle: 'swept',
    wall: '#EFE9DA',
    roofPrimary: '#5D8675',
    roofSecondary: '#496B5D',
    wood: '#AD4A38',
    stone: '#8F9994',
    swatchColors: ['#EFE9DA', '#5D8675', '#AD4A38'],
    wallPattern: 'fen',
  },
  xiang: {
    id: 'xiang',
    name: '缃壁',
    archetype: '书院',
    roofStyle: 'gable',
    wall: '#E2CA93',
    roofPrimary: '#3B464D',
    roofSecondary: '#2C363C',
    wood: '#9F6240',
    stone: '#8F9994',
    swatchColors: ['#E2CA93', '#3B464D', '#9F6240'],
    wallPattern: 'fen',
  },
  huang: {
    id: 'huang',
    name: '黄墙',
    archetype: '寺院',
    roofStyle: 'hip',
    wall: '#CFA353',
    roofPrimary: '#3B464D',
    roofSecondary: '#2C363C',
    wood: '#5E483A',
    stone: '#8F9994',
    swatchColors: ['#CFA353', '#3B464D', '#5E483A'],
    wallPattern: 'fen',
  },
  hong: {
    id: 'hong',
    name: '红墙',
    archetype: '祠庙',
    roofStyle: 'gable',
    wall: '#AE4C3A',
    roofPrimary: '#3B464D',
    roofSecondary: '#2C363C',
    wood: '#5E483A',
    stone: '#8F9994',
    swatchColors: ['#AE4C3A', '#3B464D', '#C9A24B'],
    wallPattern: 'fen',
    goldAccent: true,
  },
  mu: {
    id: 'mu',
    name: '木楼',
    archetype: '木构店铺',
    roofStyle: 'awning',
    wall: '#A16542',
    roofPrimary: '#3B464D',
    roofSecondary: '#2C363C',
    wood: '#5E483A',
    stone: '#8F9994',
    swatchColors: ['#A16542', '#3B464D', '#5E483A'],
    wallPattern: 'mu',
  },
  zhuan: {
    id: 'zhuan',
    name: '青砖',
    archetype: '砖墙宅院',
    roofStyle: 'hip',
    wall: '#8F9994',
    roofPrimary: '#3B464D',
    roofSecondary: '#2C363C',
    wood: '#5E483A',
    stone: '#8F9994',
    swatchColors: ['#8F9994', '#3B464D', '#5E483A'],
    wallPattern: 'zhuan',
  },
  yan: {
    id: 'yan',
    name: '胭脂',
    archetype: '戏楼',
    roofStyle: 'swept',
    wall: '#A75563',
    roofPrimary: '#4E6E80',
    roofSecondary: '#3C5665',
    wood: '#EFE9DA',
    stone: '#8F9994',
    swatchColors: ['#A75563', '#4E6E80', '#EFE9DA'],
    wallPattern: 'fen',
  },
  hua: {
    id: 'hua',
    name: '花青',
    archetype: '染坊',
    roofStyle: 'awning',
    wall: '#395266',
    roofPrimary: '#8F9994',
    roofSecondary: '#737E7A',
    wood: '#EFE9DA',
    stone: '#8F9994',
    swatchColors: ['#395266', '#8F9994', '#EFE9DA'],
    wallPattern: 'fen',
  },
  mo: {
    id: 'mo',
    name: '墨',
    archetype: '当铺药铺',
    roofStyle: 'gable',
    wall: '#323A3E',
    roofPrimary: '#8F9994',
    roofSecondary: '#737E7A',
    wood: '#AD4A38',
    stone: '#8F9994',
    swatchColors: ['#323A3E', '#8F9994', '#AD4A38'],
    wallPattern: 'zhuan',
  },
};

export const PALETTE_CATALOG: Record<PaletteId, PaletteSpec> = {
  ...CANONICAL_SPECS,
  ink: { ...CANONICAL_SPECS.fen, id: 'ink' },
  wood: { ...CANONICAL_SPECS.mu, id: 'wood' },
  slate: { ...CANONICAL_SPECS.zhuan, id: 'slate' },
};
