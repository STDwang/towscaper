import { LAYER_HEIGHT, PLINTH_HEIGHT } from './constants';
import { hashChance, hashFloat } from './hash';
import type { Skeleton, Vec3 } from './types';

export type LifePropKind =
  | 'stone_railing'
  | 'potted_plant'
  | 'potted_plum'
  | 'courtyard_tree'
  | 'weeping_willow'
  | 'lotus_cluster'
  | 'grass_tuft'
  | 'stone_lantern'
  | 'boat'
  | 'water_jar'
  | 'drying_rack'
  | 'bench'
  | 'bamboo_chair'
  | 'eave_lantern'
  | 'river_lantern';

export type LifePropPlacement =
  | 'plinth'
  | 'courtyard'
  | 'terrace'
  | 'street_wall'
  | 'window_pole'
  | 'dock'
  | 'eave_corner'
  | 'concave_corner'
  | 'door_eave'
  | 'open_water';

export interface LifePropSpec {
  readonly kind: LifePropKind;
  readonly label: string;
  readonly condition: string;
  readonly probability: string;
  readonly maxCount: number;
  readonly minSpacing: number;
}

/**
 * S2 生活自生小物总规范表（供单测断言上限与验收报告直接引用）：
 * 每类小物均明确写出骨架触发条件、确定性概率、数量上限（maxCount）与最小防重叠间距。
 */
export const LIFE_PROP_SPECS: Readonly<Record<LifePropKind, LifePropSpec>> = {
  stone_railing: {
    kind: 'stone_railing',
    label: '连续石栏杆',
    condition: '空台基临水边（非河埠头，边长 >= 0.35）',
    probability: '60% 区域聚类 + 两端连续补全',
    maxCount: 28,
    minSpacing: 0,
  },
  courtyard_tree: {
    kind: 'courtyard_tree',
    label: '庭院青绿小树',
    condition: 'R18 天井院必生（100%）+ 空台基非埠头角位',
    probability: '天井院 100% / 空台基 5.25%',
    maxCount: 12,
    minSpacing: 0.55,
  },
  weeping_willow: {
    kind: 'weeping_willow',
    label: '临水垂柳',
    condition: '空台基临水驳岸边角（非河埠头），枝条探向水面随风轻摆',
    probability: '42%',
    maxCount: 6,
    minSpacing: 1.55,
  },
  lotus_cluster: {
    kind: 'lotus_cluster',
    label: '岸边荷叶荷花',
    condition: '临水驳岸外侧静水区（非埠头，避开乌篷船 >= 0.78）',
    probability: '34%',
    maxCount: 14,
    minSpacing: 0.78,
  },
  grass_tuft: {
    kind: 'grass_tuft',
    label: '墙根苔草',
    condition: '一层外墙根与空台基石缝边角，柔化建筑与石台基接缝',
    probability: '墙根 46% / 台基角 28%',
    maxCount: 28,
    minSpacing: 0.34,
  },
  potted_plant: {
    kind: 'potted_plant',
    label: '石绿盆栽',
    condition: '空台基非埠头角位 + P4 露台角位',
    probability: '空台基 7% / P4 露台 18%',
    maxCount: 14,
    minSpacing: 0.36,
  },
  potted_plum: {
    kind: 'potted_plum',
    label: '青釉盆梅',
    condition: '空台基角位 + P4 露台角位 + 一层临街墙角',
    probability: '空台基 9% / P4 露台 36% / 一层临街墙 9%',
    maxCount: 12,
    minSpacing: 0.42,
  },
  water_jar: {
    kind: 'water_jar',
    label: '堆叠坛罐',
    condition: '一层临街无门外墙根 + 河埠头一侧台基角位',
    probability: '临街墙 14% / 埠头角位 32%',
    maxCount: 14,
    minSpacing: 0.42,
  },
  bamboo_chair: {
    kind: 'bamboo_chair',
    label: '江南竹椅',
    condition: '一层临街无门外墙根 + P4 露台 + 邻街空台基',
    probability: '临街墙 12% / P4 露台 34% / 空台基 7%',
    maxCount: 10,
    minSpacing: 0.46,
  },
  bench: {
    kind: 'bench',
    label: '木条凳',
    condition: '一层临街无门外墙根（墙长 >= 0.72）',
    probability: '10%',
    maxCount: 10,
    minSpacing: 0.52,
  },
  drying_rack: {
    kind: 'drying_rack',
    label: '微风晾衣（露台架 / 巷窗挑竿 / 街边架）',
    condition: 'P4 露台 + 临街巷子开窗外侧（windowVisible） + 一层临街墙根',
    probability: 'P4 露台 48% / 巷子窗外 28% / 临街墙 11%',
    maxCount: 14,
    minSpacing: 0.58,
  },
  stone_lantern: {
    kind: 'stone_lantern',
    label: '河埠头石灯',
    condition: '河埠头边角空台基内收 0.14 处',
    probability: '50%',
    maxCount: 8,
    minSpacing: 0.55,
  },
  eave_lantern: {
    kind: 'eave_lantern',
    label: '檐角与凹角灯笼（仅暮/夜点亮）',
    condition: '檐角挂点 eave_corner + V3 凹角 + 门/铺面上楣',
    probability: '檐角 26% / V3 凹角 48% / 门铺 58%',
    maxCount: 18,
    minSpacing: 0.72,
  },
  river_lantern: {
    kind: 'river_lantern',
    label: '荷花河灯（仅暮后浮现）',
    condition: '岛周平静水面 boat_spot 外延（避开停泊乌篷船 >= 0.85）',
    probability: '24%（仅当岛上有建筑时生效）',
    maxCount: 8,
    minSpacing: 1.05,
  },
  boat: {
    kind: 'boat',
    label: '乌篷小船',
    condition: '河埠头外侧水面（沿 outward 偏移 0.92）',
    probability: '50%',
    maxCount: 6,
    minSpacing: 1.15,
  },
};

export interface LifeProp {
  kind: LifePropKind;
  /** 小物底面落地中心或挂点坐标 */
  pos: Vec3;
  /** 承托面或挂点真实高度（用于不悬空断言：|pos.y - supportY| <= 0.025） */
  supportY: number;
  /** 水平朝向单位向量 */
  dir: Vec3;
  /** 可选端点（供石栏杆沿边完整铺设） */
  a?: Vec3;
  b?: Vec3;
  /** 确定性微调尺寸缩放（0.86..1.16） */
  scale: number;
  /** 确定性配色/形态变体索引（0..2） */
  variant: number;
  /** 生成语境（供几何构造器区分露台晾衣架 vs 巷窗挑竿晾衣等形态） */
  placement?: LifePropPlacement;
  /** 确定性相位（供微风摆动错开节拍） */
  phase?: number;
}

interface ScoredProp {
  prop: LifeProp;
  /** 越小越优先保留（0 = 强规则如 R18 天井院小树；1 = 优先特色位；2 = 常规位） */
  priority: number;
  tieBreak: number;
}

function cornerKey(p: Vec3): string {
  return `${Math.round(p.x * 50)},${Math.round(p.z * 50)}`;
}

function normalizeXZ(x: number, z: number): Vec3 {
  const len = Math.hypot(x, z);
  if (len < 1e-6) return { x: 1, y: 0, z: 0 };
  return { x: x / len, y: 0, z: z / len };
}

function dist3(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * B8 / S2 生活自生确定性生成器（docs/05 第 4.6 节、docs/06 第 8 节、docs/07 S2 任务卡）：
 * - 全部由确定性哈希驱动，严禁 Math.random()；
 * - 12 类生活细节：连续石栏杆、庭院青绿小树、石绿盆栽、青釉盆梅、堆叠坛罐、江南竹椅、木条凳、
 *   露台与巷子窗外微风晾衣、河埠头石灯、檐角/凹角/门楣灯笼、荷花河灯、乌篷小船；
 * - 炊烟由 skeleton.anchors(kind='chimney') 严格驱动（无烟囱屋顶绝不冒烟）；
 * - 所有类别均受 LIFE_PROP_SPECS[kind].maxCount 严格数量封顶，并强制满足 |pos.y - supportY| <= 0.025。
 */
export function evaluateLifeProps(skeleton: Skeleton, seed = 20260417): LifeProp[] {
  const buckets = new Map<LifePropKind, ScoredProp[]>();
  const pushCandidate = (prop: LifeProp, priority: number, tieBreak: number): void => {
    let list = buckets.get(prop.kind);
    if (!list) {
      list = [];
      buckets.set(prop.kind, list);
    }
    list.push({ prop, priority, tieBreak });
  };

  const occupiedPlinthQuads = new Set<number>();
  for (const m of skeleton.masses) {
    for (const c of m.cells) {
      if (c.y === 1) occupiedPlinthQuads.add(c.quadId);
    }
  }

  // 1) 石栏杆：空台基临水边（非河埠头），概率 60% 且相邻段优先连续
  interface RailingCandidate {
    quadId: number;
    edgeIdx: number;
    a: Vec3;
    b: Vec3;
    outward: Vec3;
    kA: string;
    kB: string;
    selected: boolean;
  }
  const railCandidates: RailingCandidate[] = [];
  for (const plinth of skeleton.plinths) {
    if (occupiedPlinthQuads.has(plinth.quadId)) continue;
    for (const we of plinth.waterEdges) {
      if (we.hasDock) continue;
      const len = Math.hypot(we.b.x - we.a.x, we.b.z - we.a.z);
      if (len < 0.35) continue;
      const mx = Math.round(((we.a.x + we.b.x) * 0.5) / 2.2);
      const mz = Math.round(((we.a.z + we.b.z) * 0.5) / 2.2);
      const clusterHash = hashFloat(mx * 73 + mz * 139, 11, seed, 801);
      const localHash = hashFloat(plinth.quadId, we.edgeIdx, seed, 802);
      const selected = clusterHash * 0.65 + localHash * 0.35 < 0.6;
      railCandidates.push({
        quadId: plinth.quadId,
        edgeIdx: we.edgeIdx,
        a: { x: we.a.x, y: plinth.height, z: we.a.z },
        b: { x: we.b.x, y: plinth.height, z: we.b.z },
        outward: we.outward,
        kA: cornerKey(we.a),
        kB: cornerKey(we.b),
        selected,
      });
    }
  }
  const selectedEndpoints = new Map<string, number>();
  for (const rc of railCandidates) {
    if (!rc.selected) continue;
    selectedEndpoints.set(rc.kA, (selectedEndpoints.get(rc.kA) ?? 0) + 1);
    selectedEndpoints.set(rc.kB, (selectedEndpoints.get(rc.kB) ?? 0) + 1);
  }
  for (const rc of railCandidates) {
    if (!rc.selected && (selectedEndpoints.get(rc.kA) ?? 0) > 0 && (selectedEndpoints.get(rc.kB) ?? 0) > 0) {
      rc.selected = true;
    }
    if (!rc.selected) continue;
    const mid: Vec3 = {
      x: (rc.a.x + rc.b.x) * 0.5 - rc.outward.x * 0.05,
      y: rc.a.y,
      z: (rc.a.z + rc.b.z) * 0.5 - rc.outward.z * 0.05,
    };
    pushCandidate(
      {
        kind: 'stone_railing',
        pos: mid,
        supportY: rc.a.y,
        dir: rc.outward,
        a: {
          x: rc.a.x - rc.outward.x * 0.05,
          y: rc.a.y,
          z: rc.a.z - rc.outward.z * 0.05,
        },
        b: {
          x: rc.b.x - rc.outward.x * 0.05,
          y: rc.b.y,
          z: rc.b.z - rc.outward.z * 0.05,
        },
        scale: 1,
        variant: 0,
        placement: 'plinth',
      },
      1,
      hashFloat(rc.quadId, rc.edgeIdx, seed, 803),
    );
  }

  // 2) 天井院必有一棵小树（R18 courtyard_yard，最高优先级 0，永不被上限裁剪）
  const treeQuads = new Set<number>();
  for (const f of skeleton.features) {
    if (f.kind !== 'courtyard_yard') continue;
    const supportY = PLINTH_HEIGHT;
    const ang = hashFloat(f.id, 1, seed, 810) * Math.PI * 2;
    pushCandidate(
      {
        kind: 'courtyard_tree',
        pos: { x: f.pos.x, y: supportY, z: f.pos.z },
        supportY,
        dir: { x: Math.cos(ang), y: 0, z: Math.sin(ang) },
        scale: 0.95 + hashFloat(f.id, 2, seed, 811) * 0.2,
        variant: Math.floor(hashFloat(f.id, 3, seed, 812) * 3),
        placement: 'courtyard',
      },
      0,
      hashFloat(f.id, 4, seed, 813),
    );
    for (const p of skeleton.plinths) {
      const cx = (p.corners[0].x + p.corners[1].x + p.corners[2].x + p.corners[3].x) * 0.25;
      const cz = (p.corners[0].z + p.corners[1].z + p.corners[2].z + p.corners[3].z) * 0.25;
      if (Math.hypot(cx - f.pos.x, cz - f.pos.z) < 0.7) {
        treeQuads.add(p.quadId);
      }
    }
  }

  // 3) 空台基格：小树 / 盆梅 / 盆栽 / 竹椅 + 河埠头石灯 / 坛罐 / 乌篷小船
  for (const plinth of skeleton.plinths) {
    const cx = (plinth.corners[0].x + plinth.corners[1].x + plinth.corners[2].x + plinth.corners[3].x) * 0.25;
    const cz = (plinth.corners[0].z + plinth.corners[1].z + plinth.corners[2].z + plinth.corners[3].z) * 0.25;
    const hasDock = plinth.waterEdges.some((we) => we.hasDock);

    if (!occupiedPlinthQuads.has(plinth.quadId) && !treeQuads.has(plinth.quadId) && !hasDock) {
      const roll = hashFloat(plinth.quadId, 0, seed, 820);
      const cornerIdx = Math.floor(hashFloat(plinth.quadId, 2, seed, 822) * 4);
      const cPt = plinth.corners[cornerIdx];
      const px = cx + (cPt.x - cx) * 0.42;
      const pz = cz + (cPt.z - cz) * 0.42;
      const ang = hashFloat(plinth.quadId, 3, seed, 823) * Math.PI * 2;
      const dir = { x: Math.cos(ang), y: 0, z: Math.sin(ang) };
      const scale = 0.88 + hashFloat(plinth.quadId, 4, seed, 824) * 0.2;
      const variant = Math.floor(hashFloat(plinth.quadId, 5, seed, 825) * 3);

      if (roll < 0.0525) {
        pushCandidate(
          {
            kind: 'courtyard_tree',
            pos: { x: px, y: plinth.height, z: pz },
            supportY: plinth.height,
            dir,
            scale,
            variant,
            placement: 'plinth',
          },
          2,
          roll,
        );
      } else if (roll < 0.1425) {
        // 青釉盆梅（9%）
        pushCandidate(
          {
            kind: 'potted_plum',
            pos: { x: px, y: plinth.height, z: pz },
            supportY: plinth.height,
            dir,
            scale: 0.92 + hashFloat(plinth.quadId, 6, seed, 826) * 0.18,
            variant,
            placement: 'plinth',
          },
          1,
          roll,
        );
      } else if (roll < 0.2125) {
        // 石绿盆栽（7%）
        pushCandidate(
          {
            kind: 'potted_plant',
            pos: { x: px, y: plinth.height, z: pz },
            supportY: plinth.height,
            dir,
            scale,
            variant,
            placement: 'plinth',
          },
          2,
          roll,
        );
      } else if (roll < 0.2825) {
        // 空台基竹椅（7%，朝向台基内侧或水面）
        const faceDir = normalizeXZ(cx - px, cz - pz);
        pushCandidate(
          {
            kind: 'bamboo_chair',
            pos: { x: px, y: plinth.height, z: pz },
            supportY: plinth.height,
            dir: faceDir,
            scale: 0.94 + hashFloat(plinth.quadId, 7, seed, 827) * 0.12,
            variant,
            placement: 'plinth',
          },
          2,
          roll,
        );
      }
    }

    // 3b. 河埠头石灯（50%）、埠头坛罐（32%）与外侧水面乌篷小船（50%）
    for (const we of plinth.waterEdges) {
      if (!we.hasDock) continue;
      const dx = we.b.x - we.a.x;
      const dz = we.b.z - we.a.z;
      const len = Math.hypot(dx, dz) || 1;
      const tx = dx / len;
      const tz = dz / len;

      const lanternSide = hashChance(plinth.quadId, we.edgeIdx, seed, 0.5, 831) ? 0.14 : 0.86;
      if (!occupiedPlinthQuads.has(plinth.quadId) && hashChance(plinth.quadId, we.edgeIdx, seed, 0.5, 830)) {
        const lx = we.a.x + dx * lanternSide - we.outward.x * 0.14;
        const lz = we.a.z + dz * lanternSide - we.outward.z * 0.14;
        pushCandidate(
          {
            kind: 'stone_lantern',
            pos: { x: lx, y: plinth.height, z: lz },
            supportY: plinth.height,
            dir: we.outward,
            scale: 0.94 + hashFloat(plinth.quadId, we.edgeIdx, seed, 832) * 0.12,
            variant: 0,
            placement: 'dock',
          },
          1,
          hashFloat(plinth.quadId, we.edgeIdx, seed, 833),
        );
      }

      // 埠头另一侧可摆一簇堆叠陶罐（32%）
      if (!occupiedPlinthQuads.has(plinth.quadId) && hashChance(plinth.quadId, we.edgeIdx, seed, 0.32, 835)) {
        const jarSide = lanternSide < 0.5 ? 0.84 : 0.16;
        const jx = we.a.x + dx * jarSide - we.outward.x * 0.18;
        const jz = we.a.z + dz * jarSide - we.outward.z * 0.18;
        pushCandidate(
          {
            kind: 'water_jar',
            pos: { x: jx, y: plinth.height, z: jz },
            supportY: plinth.height,
            dir: we.outward,
            scale: 0.92 + hashFloat(plinth.quadId, we.edgeIdx, seed, 836) * 0.16,
            variant: Math.floor(hashFloat(plinth.quadId, we.edgeIdx, seed, 837) * 3),
            placement: 'dock',
          },
          1,
          hashFloat(plinth.quadId, we.edgeIdx, seed, 838),
        );
      }

      // 乌篷小船：停泊在河埠头外侧水面（沿 outward 偏移 0.92，平行岸线）
      if (hashChance(plinth.quadId, we.edgeIdx, seed, 0.5, 840)) {
        const bx = (we.a.x + we.b.x) * 0.5 + we.outward.x * 0.92;
        const bz = (we.a.z + we.b.z) * 0.5 + we.outward.z * 0.92;
        const flip = hashChance(plinth.quadId, we.edgeIdx, seed, 0.5, 841) ? 1 : -1;
        pushCandidate(
          {
            kind: 'boat',
            pos: { x: bx, y: 0, z: bz },
            supportY: 0,
            dir: { x: tx * flip, y: 0, z: tz * flip },
            scale: 0.92 + hashFloat(plinth.quadId, we.edgeIdx, seed, 842) * 0.16,
            variant: Math.floor(hashFloat(plinth.quadId, we.edgeIdx, seed, 843) * 2),
            placement: 'dock',
          },
          1,
          hashFloat(plinth.quadId, we.edgeIdx, seed, 844),
        );
      }
    }
  }

  // 4) 露台（P4）：晾衣架（48%）、青釉盆梅（36%）、竹椅（34%）、石绿盆栽（18%）
  for (const roof of skeleton.roofs) {
    if (roof.pClass !== 'P4' || !roof.cellQuads || roof.cellQuads.length === 0) continue;
    const baseY = roof.baseY ?? PLINTH_HEIGHT + roof.level * LAYER_HEIGHT;
    const cq = roof.cellQuads[0];
    const cx = (cq.corners[0].x + cq.corners[1].x + cq.corners[2].x + cq.corners[3].x) * 0.25;
    const cz = (cq.corners[0].z + cq.corners[1].z + cq.corners[2].z + cq.corners[3].z) * 0.25;
    const edgeDir = normalizeXZ(cq.corners[1].x - cq.corners[0].x, cq.corners[1].z - cq.corners[0].z);
    const edgeNormal: Vec3 = { x: -edgeDir.z, y: 0, z: edgeDir.x };

    // 4a. 露台晾衣架（居中偏侧，迎风轻摆）
    if (hashChance(roof.id, roof.level, seed, 0.48, 8450)) {
      pushCandidate(
        {
          kind: 'drying_rack',
          pos: { x: cx - edgeNormal.x * 0.08, y: baseY, z: cz - edgeNormal.z * 0.08 },
          supportY: baseY,
          dir: edgeNormal,
          scale: 0.9 + hashFloat(roof.id, 1, seed, 8451) * 0.12,
          variant: Math.floor(hashFloat(roof.id, 2, seed, 8452) * 3),
          placement: 'terrace',
          phase: hashFloat(roof.id, 3, seed, 8453) * Math.PI * 2,
        },
        0,
        hashFloat(roof.id, 4, seed, 8454),
      );
    }

    // 4b. 露台角位盆梅（36%）或石绿盆栽（18%）
    const cornerA = cq.corners[Math.floor(hashFloat(roof.id, 1, seed, 846) * 4)];
    const pxA = cx + (cornerA.x - cx) * 0.48;
    const pzA = cz + (cornerA.z - cz) * 0.48;
    const plantRoll = hashFloat(roof.id, roof.level, seed, 845);
    if (plantRoll < 0.36) {
      pushCandidate(
        {
          kind: 'potted_plum',
          pos: { x: pxA, y: baseY, z: pzA },
          supportY: baseY,
          dir: edgeDir,
          scale: 0.9 + hashFloat(roof.id, 2, seed, 847) * 0.16,
          variant: Math.floor(hashFloat(roof.id, 3, seed, 848) * 3),
          placement: 'terrace',
        },
        0,
        plantRoll,
      );
    } else if (plantRoll < 0.54) {
      pushCandidate(
        {
          kind: 'potted_plant',
          pos: { x: pxA, y: baseY, z: pzA },
          supportY: baseY,
          dir: edgeDir,
          scale: 0.86 + hashFloat(roof.id, 2, seed, 847) * 0.16,
          variant: Math.floor(hashFloat(roof.id, 3, seed, 848) * 3),
          placement: 'terrace',
        },
        1,
        plantRoll,
      );
    }

    // 4c. 露台对角位竹椅（34%）
    if (hashChance(roof.id, roof.level, seed, 0.34, 8460)) {
      const oppIdx = (Math.floor(hashFloat(roof.id, 1, seed, 846) * 4) + 2) % 4;
      const cornerB = cq.corners[oppIdx];
      const pxB = cx + (cornerB.x - cx) * 0.36;
      const pzB = cz + (cornerB.z - cz) * 0.36;
      pushCandidate(
        {
          kind: 'bamboo_chair',
          pos: { x: pxB, y: baseY, z: pzB },
          supportY: baseY,
          dir: normalizeXZ(cx - pxB, cz - pzB),
          scale: 0.92 + hashFloat(roof.id, 5, seed, 8461) * 0.12,
          variant: Math.floor(hashFloat(roof.id, 6, seed, 8462) * 3),
          placement: 'terrace',
        },
        0,
        hashFloat(roof.id, 7, seed, 8463),
      );
    }
  }

  // 5) 临街一层墙根小物 + 巷子窗外挑竿晾衣 + 门楣灯笼
  for (const wall of skeleton.walls) {
    if (wall.kind !== 'exterior') continue;
    const dx = wall.b.x - wall.a.x;
    const dz = wall.b.z - wall.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.62) continue;
    const rx = dx / len;
    const rz = dz / len;

    // 5a. 巷子窗外挑竿晾衣（临街任意楼层可见窗，28% 概率，高优先级展示烟火气）
    if (
      wall.facing === 'street' &&
      wall.opening === 'window' &&
      wall.windowVisible !== false &&
      len >= 0.68 &&
      hashChance(wall.id, wall.level, seed, 0.28, 860)
    ) {
      const sillY = wall.a.y + wall.height * 0.36;
      const px = (wall.a.x + wall.b.x) * 0.5 + wall.outward.x * 0.04;
      const pz = (wall.a.z + wall.b.z) * 0.5 + wall.outward.z * 0.04;
      pushCandidate(
        {
          kind: 'drying_rack',
          pos: { x: px, y: sillY, z: pz },
          supportY: sillY,
          dir: wall.outward,
          scale: Math.min(1.06, Math.max(0.84, len * 0.82)),
          variant: Math.floor(hashFloat(wall.id, wall.level, seed, 861) * 3),
          placement: 'window_pole',
          phase: hashFloat(wall.id, wall.level + 7, seed, 862) * Math.PI * 2,
        },
        0,
        hashFloat(wall.id, wall.level, seed, 863),
      );
    }

    // 5b. 门与铺面上楣侧挂灯笼（统一由 props.ts 管理，受 eave_lantern 封顶控制）
    if (
      wall.level === 1 &&
      (wall.opening === 'door' || wall.opening === 'backdoor' || wall.opening === 'shopfront') &&
      hashChance(wall.id, wall.level, seed, 0.58, 870)
    ) {
      const side = hashChance(wall.id, 1, seed, 0.5, 871) ? 1 : -1;
      const openW = wall.opening === 'shopfront' ? Math.min(len * 0.72, 0.68) : Math.min(len * 0.42, 0.36);
      const openH = wall.opening === 'shopfront' ? wall.height * 0.68 : wall.height * 0.66;
      const hangY = wall.a.y + openH + 0.04;
      const latOffset = Math.min(len * 0.44, openW * 0.5 + 0.065);
      const px = (wall.a.x + wall.b.x) * 0.5 + rx * side * latOffset + wall.outward.x * 0.07;
      const pz = (wall.a.z + wall.b.z) * 0.5 + rz * side * latOffset + wall.outward.z * 0.07;
      pushCandidate(
        {
          kind: 'eave_lantern',
          pos: { x: px, y: hangY, z: pz },
          supportY: hangY,
          dir: wall.outward,
          scale: 1,
          variant: wall.opening === 'shopfront' ? 1 : 0,
          placement: 'door_eave',
        },
        1,
        hashFloat(wall.id, 2, seed, 872),
      );
    }

    // 5c. 一层临街无门外墙根：堆叠坛罐（14%）、江南竹椅（12%）、街边晾衣架（11%）、木条凳（10%）、青釉盆梅（9%）
    if (
      wall.level === 1 &&
      wall.facing === 'street' &&
      wall.opening !== 'door' &&
      wall.opening !== 'shopfront' &&
      len >= 0.72
    ) {
      const roll = hashFloat(wall.id, wall.level, seed, 850);
      if (roll < 0.56) {
        const t = 0.28 + hashFloat(wall.id, 2, seed, 851) * 0.44;
        const supportY = wall.a.y;
        const scale = 0.92 + hashFloat(wall.id, 3, seed, 852) * 0.14;
        const variant = Math.floor(hashFloat(wall.id, 4, seed, 853) * 3);
        const phase = hashFloat(wall.id, 5, seed, 854) * Math.PI * 2;

        let kind: LifePropKind;
        let offsetOut = 0.18;
        if (roll < 0.14) {
          kind = 'water_jar';
          offsetOut = 0.17;
        } else if (roll < 0.26) {
          kind = 'bamboo_chair';
          offsetOut = 0.2;
        } else if (roll < 0.37) {
          kind = 'drying_rack';
          offsetOut = 0.21;
        } else if (roll < 0.47) {
          kind = 'bench';
          offsetOut = 0.18;
        } else {
          kind = 'potted_plum';
          offsetOut = 0.17;
        }

        const px = wall.a.x + dx * t + wall.outward.x * offsetOut;
        const pz = wall.a.z + dz * t + wall.outward.z * offsetOut;
        pushCandidate(
          {
            kind,
            pos: { x: px, y: supportY, z: pz },
            supportY,
            dir: wall.outward,
            scale,
            variant,
            placement: 'street_wall',
            phase,
          },
          1,
          roll,
        );
      }
    }
  }

  // 6) 檐角灯笼（eave_corner 挂点 26%）与 V3 凹角灯笼（48%）
  for (let i = 0; i < skeleton.anchors.length; i++) {
    const a = skeleton.anchors[i];
    if (a.kind !== 'eave_corner') continue;
    // 优先挂在一至三层檐角，避免极高阁顶细碎过密
    if (a.pos.y > PLINTH_HEIGHT + LAYER_HEIGHT * 3.6) continue;
    if (!hashChance(i + 17, Math.round(a.pos.y * 10), seed, 0.26, 875)) continue;
    const out = normalizeXZ(a.dir.x, a.dir.z);
    // 挂点紧贴飞檐角正下方内收 0.06 处檐底，灯杆向上衔接檐底、灯身自然垂悬于檐角之下
    const hangY = a.pos.y - 0.075;
    pushCandidate(
      {
        kind: 'eave_lantern',
        pos: {
          x: a.pos.x - out.x * 0.06,
          y: hangY,
          z: a.pos.z - out.z * 0.06,
        },
        supportY: hangY,
        dir: out,
        scale: 0.96 + hashFloat(i, 2, seed, 876) * 0.1,
        variant: 0,
        placement: 'eave_corner',
      },
      a.pos.y <= PLINTH_HEIGHT + LAYER_HEIGHT * 1.6 ? 0 : 1,
      hashFloat(i, 3, seed, 877),
    );
  }

  if (skeleton.corners) {
    for (const c of skeleton.corners) {
      if (c.vClass !== 'V3' || c.level > 2) continue;
      if (!hashChance(c.vertexId, c.level, seed, 0.48, 880)) continue;
      const hangY = c.pos.y + LAYER_HEIGHT - 0.04;
      pushCandidate(
        {
          kind: 'eave_lantern',
          pos: { x: c.pos.x, y: hangY, z: c.pos.z },
          supportY: hangY,
          dir: { x: 1, y: 0, z: 0 },
          scale: 0.94,
          variant: 2,
          placement: 'concave_corner',
        },
        0,
        hashFloat(c.vertexId, c.level, seed, 881),
      );
    }
  }

  // 先确定最终停泊小船坐标，供荷花河灯避让
  const selectedBoats: LifeProp[] = [];
  const boatCandidates = buckets.get('boat') ?? [];
  boatCandidates.sort((a, b) => a.priority - b.priority || a.tieBreak - b.tieBreak);
  const boatSpec = LIFE_PROP_SPECS.boat;
  for (const item of boatCandidates) {
    if (selectedBoats.length >= boatSpec.maxCount) break;
    if (selectedBoats.some((b) => dist3(b.pos, item.prop.pos) < boatSpec.minSpacing)) continue;
    selectedBoats.push(item.prop);
  }

  // 7) 荷花河灯（仅当岛上有建筑时生成，浮于岛周水面 boat_spot 外延，避开小船 >= 0.85；暮后由着色器显影）
  if (skeleton.masses.length > 0) {
    for (let i = 0; i < skeleton.anchors.length; i++) {
      const a = skeleton.anchors[i];
      if (a.kind !== 'boat_spot') continue;
      if (!hashChance(i + 31, 1, seed, 0.24, 890)) continue;
      const out = normalizeXZ(a.dir.x, a.dir.z);
      const driftOut = 0.55 + hashFloat(i, 2, seed, 891) * 0.95;
      const lat = (hashFloat(i, 3, seed, 892) - 0.5) * 0.55;
      const px = a.pos.x + out.x * driftOut - out.z * lat;
      const pz = a.pos.z + out.z * driftOut + out.x * lat;
      const pos: Vec3 = { x: px, y: 0, z: pz };
      if (selectedBoats.some((b) => Math.hypot(b.pos.x - px, b.pos.z - pz) < 0.85)) continue;
      const ang = hashFloat(i, 4, seed, 893) * Math.PI * 2;
      pushCandidate(
        {
          kind: 'river_lantern',
          pos,
          supportY: 0,
          dir: { x: Math.cos(ang), y: 0, z: Math.sin(ang) },
          scale: 0.9 + hashFloat(i, 5, seed, 894) * 0.22,
          variant: Math.floor(hashFloat(i, 6, seed, 895) * 3),
          placement: 'open_water',
          phase: hashFloat(i, 7, seed, 896) * Math.PI * 2,
        },
        1,
        hashFloat(i, 8, seed, 897),
      );
    }
  }

  // 7b) 自生植被层（对标 Tiny Glade 绿意扎根感）：临水垂柳 + 岸边荷叶荷花 + 墙根苔草
  const plinthCenters: Array<{ x: number; z: number }> = [];
  for (const plinth of skeleton.plinths) {
    plinthCenters.push({
      x: (plinth.corners[0].x + plinth.corners[1].x + plinth.corners[2].x + plinth.corners[3].x) * 0.25,
      z: (plinth.corners[0].z + plinth.corners[1].z + plinth.corners[2].z + plinth.corners[3].z) * 0.25,
    });
  }

  for (const plinth of skeleton.plinths) {
    const hasDock = plinth.waterEdges.some((we) => we.hasDock);
    const isEmptyPlinth = !occupiedPlinthQuads.has(plinth.quadId) && !treeQuads.has(plinth.quadId);
    const cx = (plinth.corners[0].x + plinth.corners[1].x + plinth.corners[2].x + plinth.corners[3].x) * 0.25;
    const cz = (plinth.corners[0].z + plinth.corners[1].z + plinth.corners[2].z + plinth.corners[3].z) * 0.25;

    for (const we of plinth.waterEdges) {
      if (we.hasDock) continue;
      const dx = we.b.x - we.a.x;
      const dz = we.b.z - we.a.z;
      const len = Math.hypot(dx, dz);
      if (len < 0.35) continue;

      // 临水垂柳：长在空台基临水边偏角位，树干与柳丝自然探向水面
      if (isEmptyPlinth && !hasDock && hashChance(plinth.quadId, we.edgeIdx, seed, 0.42, 910)) {
        const edgeT = hashChance(plinth.quadId, we.edgeIdx, seed, 0.5, 911) ? 0.24 : 0.76;
        const wx = we.a.x + dx * edgeT - we.outward.x * 0.18;
        const wz = we.a.z + dz * edgeT - we.outward.z * 0.18;
        pushCandidate(
          {
            kind: 'weeping_willow',
            pos: { x: wx, y: plinth.height, z: wz },
            supportY: plinth.height,
            dir: we.outward,
            scale: 0.92 + hashFloat(plinth.quadId, we.edgeIdx, seed, 912) * 0.24,
            variant: Math.floor(hashFloat(plinth.quadId, we.edgeIdx, seed, 913) * 3),
            placement: 'plinth',
            phase: hashFloat(plinth.quadId, we.edgeIdx, seed, 914) * Math.PI * 2,
          },
          0,
          hashFloat(plinth.quadId, we.edgeIdx, seed, 915),
        );
      }

      // 岸边荷叶荷花：浮于非埠头驳岸外侧静水，避开停泊小船与其他台基
      if (hashChance(plinth.quadId, we.edgeIdx, seed, 0.34, 920)) {
        const edgeT = 0.22 + hashFloat(plinth.quadId, we.edgeIdx, seed, 921) * 0.56;
        const outDist = 0.48 + hashFloat(plinth.quadId, we.edgeIdx, seed, 922) * 0.55;
        const lx = we.a.x + dx * edgeT + we.outward.x * outDist;
        const lz = we.a.z + dz * edgeT + we.outward.z * outDist;
        const nearBoat = selectedBoats.some((b) => Math.hypot(b.pos.x - lx, b.pos.z - lz) < 0.78);
        const insidePlinth = plinthCenters.some((pc) => Math.hypot(pc.x - lx, pc.z - lz) < 0.62);
        if (!nearBoat && !insidePlinth) {
          const ang = hashFloat(plinth.quadId, we.edgeIdx, seed, 923) * Math.PI * 2;
          pushCandidate(
            {
              kind: 'lotus_cluster',
              pos: { x: lx, y: 0, z: lz },
              supportY: 0,
              dir: { x: Math.cos(ang), y: 0, z: Math.sin(ang) },
              scale: 0.88 + hashFloat(plinth.quadId, we.edgeIdx, seed, 924) * 0.26,
              variant: Math.floor(hashFloat(plinth.quadId, we.edgeIdx, seed, 925) * 3),
              placement: 'open_water',
              phase: hashFloat(plinth.quadId, we.edgeIdx, seed, 926) * Math.PI * 2,
            },
            1,
            hashFloat(plinth.quadId, we.edgeIdx, seed, 927),
          );
        }
      }
    }

    // 空台基边角石缝小草（28%）
    if (isEmptyPlinth && !hasDock && hashChance(plinth.quadId, 9, seed, 0.28, 930)) {
      const cIdx = Math.floor(hashFloat(plinth.quadId, 1, seed, 931) * 4);
      const cPt = plinth.corners[cIdx];
      const gx = cx + (cPt.x - cx) * 0.72;
      const gz = cz + (cPt.z - cz) * 0.72;
      const ang = hashFloat(plinth.quadId, 2, seed, 932) * Math.PI * 2;
      pushCandidate(
        {
          kind: 'grass_tuft',
          pos: { x: gx, y: plinth.height, z: gz },
          supportY: plinth.height,
          dir: { x: Math.cos(ang), y: 0, z: Math.sin(ang) },
          scale: 0.86 + hashFloat(plinth.quadId, 3, seed, 933) * 0.26,
          variant: Math.floor(hashFloat(plinth.quadId, 4, seed, 934) * 3),
          placement: 'plinth',
          phase: hashFloat(plinth.quadId, 5, seed, 935) * Math.PI * 2,
        },
        2,
        hashFloat(plinth.quadId, 6, seed, 936),
      );
    }
  }

  // 一层临街外墙根苔草（紧贴墙脚接缝，46%，优先柔化建筑与台基硬切边）
  for (const wall of skeleton.walls) {
    if (wall.kind !== 'exterior' || wall.level !== 1 || wall.facing !== 'street') continue;
    const dx = wall.b.x - wall.a.x;
    const dz = wall.b.z - wall.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.45) continue;
    if (!hashChance(wall.id, wall.level, seed, 0.46, 940)) continue;
    // 避开门洞正中，优先长在墙角两端
    const t = hashChance(wall.id, 1, seed, 0.5, 941)
      ? 0.12 + hashFloat(wall.id, 2, seed, 942) * 0.14
      : 0.74 + hashFloat(wall.id, 2, seed, 942) * 0.14;
    const gx = wall.a.x + dx * t + wall.outward.x * 0.065;
    const gz = wall.a.z + dz * t + wall.outward.z * 0.065;
    pushCandidate(
      {
        kind: 'grass_tuft',
        pos: { x: gx, y: wall.a.y, z: gz },
        supportY: wall.a.y,
        dir: wall.outward,
        scale: 0.9 + hashFloat(wall.id, 3, seed, 943) * 0.25,
        variant: Math.floor(hashFloat(wall.id, 4, seed, 944) * 3),
        placement: 'street_wall',
        phase: hashFloat(wall.id, 5, seed, 945) * Math.PI * 2,
      },
      1,
      hashFloat(wall.id, 6, seed, 946),
    );
  }

  // 8) 按类别确定性排序、防重叠去重与 maxCount 严格封顶
  const props: LifeProp[] = [];
  const placedGroundSpots: Vec3[] = [];
  const groundKinds = new Set<LifePropKind>([
    'courtyard_tree',
    'weeping_willow',
    'potted_plant',
    'potted_plum',
    'water_jar',
    'bamboo_chair',
    'bench',
    'stone_lantern',
  ]);

  const orderedKinds: LifePropKind[] = [
    'stone_railing',
    'courtyard_tree',
    'weeping_willow',
    'stone_lantern',
    'boat',
    'drying_rack',
    'potted_plum',
    'water_jar',
    'bamboo_chair',
    'bench',
    'potted_plant',
    'grass_tuft',
    'lotus_cluster',
    'eave_lantern',
    'river_lantern',
  ];

  for (const kind of orderedKinds) {
    if (kind === 'boat') {
      props.push(...selectedBoats);
      continue;
    }
    const list = buckets.get(kind);
    if (!list || list.length === 0) continue;
    list.sort((a, b) => a.priority - b.priority || a.tieBreak - b.tieBreak);

    const spec = LIFE_PROP_SPECS[kind];
    const acceptedForKind: LifeProp[] = [];
    for (const item of list) {
      if (acceptedForKind.length >= spec.maxCount) break;
      const p = item.prop;

      // 同类最小间距
      if (spec.minSpacing > 0 && acceptedForKind.some((ex) => dist3(ex.pos, p.pos) < spec.minSpacing)) {
        continue;
      }

      // 地面/露台类小物跨类别防重叠（同一角落不堆叠两件不同家具）
      const isStandingRack = kind === 'drying_rack' && p.placement !== 'window_pole';
      if (groundKinds.has(kind) || isStandingRack) {
        if (
          placedGroundSpots.some(
            (g) => Math.abs(g.y - p.pos.y) < 0.25 && Math.hypot(g.x - p.pos.x, g.z - p.pos.z) < 0.34,
          )
        ) {
          continue;
        }
        placedGroundSpots.push(p.pos);
      }

      acceptedForKind.push(p);
      props.push(p);
    }
  }

  return props;
}
