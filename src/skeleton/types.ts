import type { PaletteId } from '../game/types';

/**
 * 骨架共享契约（03-搭建玩法与骨架设计.md 第 6 节）
 * 纯数据结构，严禁依赖 three，确保 game / skeleton 层可在 Node 下独立单测。
 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** docs/06 第 4.5 节：V 组竖向转角分类 */
export type CornerVClass = 'V1' | 'V2' | 'V3' | 'V4' | 'V5' | 'V6' | 'V7' | 'V8';

export interface CornerJoint {
  vertexId: number;
  level: number;
  pos: Vec3;
  vClass: CornerVClass;
  massIds: number[];
}

export interface Skeleton {
  revision: number; // 每次编辑加一
  seed: number; // 岛种子
  masses: Mass[];
  plinths: Plinth[]; // 第 0 层石台基格
  walls: WallSegment[];
  roofs: RoofPatch[];
  supports: Support[]; // 斜撑、吊脚柱、石拱
  features: Feature[]; // 埠头、亭、阁、池、天井院、美人靠
  anchors: Anchor[]; // 给置景和意象用的挂点
  openWater: number[]; // 空水面的格子编号
  /** J3：按角点与楼层分类的 V1–V8 竖向转角数组 */
  corners?: CornerJoint[];
}

export interface Mass {
  id: number;
  palette: PaletteId;
  cells: Array<{ quadId: number; y: number }>;
  bounds: { min: Vec3; max: Vec3 };
  lastEditedAt: number; // 镜头选址用：优先拍最近改动的体块
}

export interface Plinth {
  quadId: number;
  corners: Vec3[]; // 顶面四角世界坐标（逆时针）
  height: number;
  waterEdges: Array<{
    edgeIdx: number;
    a: Vec3;
    b: Vec3;
    outward: Vec3;
    hasDock: boolean; // R2 河埠头标记
  }>;
}

/** docs/06 第 4.4 节：W 组墙面水平缝分类 */
export type WallWClass = 'W1' | 'W2' | 'W3' | 'W4' | 'W5' | 'W6' | 'W7' | 'W8';

export interface WallSegment {
  id: number;
  massId: number;
  level: number; // 楼层，从 1 起
  a: Vec3;
  b: Vec3; // 墙脚线两端，世界坐标
  height: number;
  outward: Vec3; // 朝外法线
  kind: 'exterior' | 'party' | 'gable';
  facing: 'water' | 'street' | 'roof' | 'air';
  opening: 'none' | 'window' | 'door' | 'shopfront' | 'backdoor' | 'balcony';
  underEave: boolean; // 做旧遮罩用：檐下雨痕
  touchesGround: boolean; // 做旧遮罩用：墙根潮湿
  horseHeadTop?: boolean; // R5 分户墙顶部升出马头墙标记
  /** B3：同面外墙上下层对齐的 70% 开窗可见性（仅 window 有效） */
  windowVisible?: boolean;
  /** J2：外墙顶部水平缝分类 W1–W8 */
  wTop?: WallWClass;
  /** J2：外墙底部水平缝分类 W1–W8 */
  wBottom?: WallWClass;
}

export type RoofEdgeKind = 'eave' | 'gable' | 'abut';

/** docs/06 第 4.2 节：P 组屋面类型（P1 亭 / P2 阁顶 / P3 廊屋顶 / P4 露台 / P5 披檐 / P6 合院顶 / P7 歇山小顶 / P8 双坡顶） */
export type RoofPClass = 'P1' | 'P2' | 'P3' | 'P4' | 'P5' | 'P6' | 'P7' | 'P8';

/** docs/06 第 4.3 节：T 组屋面边缘分类 */
export type RoofTClass = 'T1' | 'T2' | 'T3' | 'T4' | 'T5' | 'T6' | 'T7' | 'T8';

export interface RoofEdge {
  a: Vec3;
  b: Vec3;
  outward: Vec3;
  kind: RoofEdgeKind;
  /** J1：屋面边缘 T1–T8 分类 */
  tClass?: RoofTClass;
  /** J1：T5 贴邻异体块高墙时对方墙面色板 */
  abutPalette?: PaletteId;
}

export interface RoofCellQuad {
  quadId: number;
  corners: [Vec3, Vec3, Vec3, Vec3];
}

export interface RoofPatch {
  id: number;
  massId: number;
  level: number;
  baseY?: number;
  outline: Vec3[]; // 檐口轮廓，逆时针
  ridge: [Vec3, Vec3] | null; // 攒尖顶为 null
  kind: 'gable' | 'lean_to' | 'courtyard' | 'spire';
  eaveCorners: Vec3[]; // 起翘檐角的位置
  cellIds: number[]; // 组成该屋面片的 quadId 列表
  edges?: RoofEdge[]; // B1 高度场屋面边界分类（eave / gable / abut）
  cellQuads?: RoofCellQuad[]; // B1 6x6 细分屋面用的每格四角坐标
  /** J1：P 组屋面类型 P1–P8 */
  pClass?: RoofPClass;
  /** J1：P8 双坡顶两端自由时为悬山（山面出挑 0.10），贴分户墙为硬山 */
  isOverhangingGable?: boolean;
}

export interface Support {
  id: number;
  massId: number;
  quadId: number;
  level: number;
  kind: 'corbel' | 'stilt' | 'arch_bridge' | 'street_arch';
  topPos: Vec3;
  bottomPos: Vec3;
  dir: Vec3;
  /** B3：R14 吊脚柱所在的网格角点顶点索引（相邻悬空格共用角点柱、同层去重） */
  cornerVertexId?: number;
  /** B3：落水柱脚标记，供水面着色器画泡沫环 */
  touchesWater?: boolean;
}

export interface Feature {
  id: number;
  kind: 'dock' | 'pavilion' | 'tower' | 'pond' | 'courtyard_yard' | 'balcony' | 'staircase';
  quadId: number;
  massId: number | null;
  pos: Vec3;
  dir: Vec3;
  staircase?: {
    lower: Vec3;
    upper: Vec3;
    width: number;
    stepCount: number;
  };
}

export interface Anchor {
  kind: 'chimney' | 'eave_corner' | 'tree_spot' | 'boat_spot' | 'rain_chain' | 'dock';
  pos: Vec3;
  dir: Vec3;
  massId: number | null;
}
