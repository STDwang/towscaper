export type PaletteId = 'ink' | 'wood' | 'slate';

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
  wall: string;
  roofPrimary: string;
  roofSecondary: string;
  wood: string;
  stone: string;
  swatchColors: [string, string];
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

export const PALETTE_CATALOG: Record<PaletteId, PaletteSpec> = {
  ink: {
    id: 'ink',
    name: '白墙黛瓦',
    wall: '#F4EFE6',
    roofPrimary: '#3B4A54',
    roofSecondary: '#2C3841',
    wood: '#8C5A3C',
    stone: '#99A5A4',
    swatchColors: ['#F4EFE6', '#3B4A54'],
  },
  wood: {
    id: 'wood',
    name: '暖木朱廊',
    wall: '#EFE6D7',
    roofPrimary: '#4C433E',
    roofSecondary: '#36302C',
    wood: '#9A4B37',
    stone: '#9EA29C',
    swatchColors: ['#EFE6D7', '#9A4B37'],
  },
  slate: {
    id: 'slate',
    name: '青砖灰瓦',
    wall: '#DCE0DC',
    roofPrimary: '#404E55',
    roofSecondary: '#2E3A40',
    wood: '#6F5644',
    stone: '#8A9697',
    swatchColors: ['#DCE0DC', '#404E55'],
  },
};
