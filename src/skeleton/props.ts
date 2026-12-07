import { PLINTH_HEIGHT } from './constants';
import { hashChance, hashFloat } from './hash';
import { roofHeightAt } from './roofField';
import type { Skeleton, Vec3 } from './types';

export type LifePropKind =
  | 'stone_railing'
  | 'potted_plant'
  | 'courtyard_tree'
  | 'stone_lantern'
  | 'boat'
  | 'water_jar'
  | 'drying_rack'
  | 'bench'
  | 'ridge_egret';

export interface LifeProp {
  kind: LifePropKind;
  /** 小物底面落地中心坐标 */
  pos: Vec3;
  /** 承托面真实高度（用于不悬空断言：|pos.y - supportY| <= 0.025） */
  supportY: number;
  /** 水平朝向单位向量 */
  dir: Vec3;
  /** 可选端点（供石栏杆沿边完整铺设） */
  a?: Vec3;
  b?: Vec3;
  /** 确定性微调尺寸缩放（0.88..1.14） */
  scale: number;
  /** 确定性配色变体索引（0..2） */
  variant: number;
}

function cornerKey(p: Vec3): string {
  return `${Math.round(p.x * 50)},${Math.round(p.z * 50)}`;
}

/**
 * B8 生活细节确定性生成器（docs/05 第 4.6 节、docs/06 第 8 节）：
 * - 全部由确定性哈希驱动，严禁 Math.random()；
 * - 7 类小物：连续石栏杆、天井院必有小树与空台基盆栽/小树、河埠头石灯、河埠头外侧乌篷小船、
 *   临街墙根水缸/晾衣杆/木条凳、屋脊栖息白鹭（全岛 1–3 只）；
 * - 每件小物均精确落位在承托面（台基顶面 / 露台面 / 水面 / 屋脊高度）上，杜绝悬空。
 */
export function evaluateLifeProps(skeleton: Skeleton, seed = 20260417): LifeProp[] {
  const props: LifeProp[] = [];

  const occupiedPlinthQuads = new Set<number>();
  for (const m of skeleton.masses) {
    for (const c of m.cells) {
      if (c.y === 1) occupiedPlinthQuads.add(c.quadId);
    }
  }

  // 建立台基中心索引，供天井院/空台基避让河埠头
  const plinthByQuad = new Map<number, (typeof skeleton.plinths)[number]>();
  for (const p of skeleton.plinths) {
    plinthByQuad.set(p.quadId, p);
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
      // 用边的空间中点做局部区域聚类哈希，使相邻临水段倾向成排连续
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
  // 连续性补全：若某候选边两端点都连着已选栏杆，则补全避免中间断一格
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
    props.push({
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
    });
  }

  // 2) 天井院必有一棵小树（R18 courtyard_yard）
  const treeQuads = new Set<number>();
  for (const f of skeleton.features) {
    if (f.kind !== 'courtyard_yard') continue;
    const supportY = PLINTH_HEIGHT;
    const ang = hashFloat(f.id, 1, seed, 810) * Math.PI * 2;
    props.push({
      kind: 'courtyard_tree',
      pos: { x: f.pos.x, y: supportY, z: f.pos.z },
      supportY,
      dir: { x: Math.cos(ang), y: 0, z: Math.sin(ang) },
      scale: 0.95 + hashFloat(f.id, 2, seed, 811) * 0.2,
      variant: Math.floor(hashFloat(f.id, 3, seed, 812) * 3),
    });
    // 记录就近台基格避免重复放盆栽
    for (const p of skeleton.plinths) {
      const cx = (p.corners[0].x + p.corners[1].x + p.corners[2].x + p.corners[3].x) * 0.25;
      const cz = (p.corners[0].z + p.corners[1].z + p.corners[2].z + p.corners[3].z) * 0.25;
      if (Math.hypot(cx - f.pos.x, cz - f.pos.z) < 0.7) {
        treeQuads.add(p.quadId);
      }
    }
  }

  // 3) 空台基格：盆栽与小树（概率 15%，避开河埠头主通道）+ 河埠头石灯（50%）+ 河埠头外侧乌篷小船（50%）
  for (const plinth of skeleton.plinths) {
    const cx = (plinth.corners[0].x + plinth.corners[1].x + plinth.corners[2].x + plinth.corners[3].x) * 0.25;
    const cz = (plinth.corners[0].z + plinth.corners[1].z + plinth.corners[2].z + plinth.corners[3].z) * 0.25;
    const hasDock = plinth.waterEdges.some((we) => we.hasDock);

    // 3a. 空台基盆栽与小树（15%）
    if (!occupiedPlinthQuads.has(plinth.quadId) && !treeQuads.has(plinth.quadId) && !hasDock) {
      if (hashChance(plinth.quadId, 0, seed, 0.15, 820)) {
        const isSmallTree = hashChance(plinth.quadId, 1, seed, 0.35, 821);
        const cornerIdx = Math.floor(hashFloat(plinth.quadId, 2, seed, 822) * 4);
        const cPt = plinth.corners[cornerIdx];
        // 靠角位内收 0.32 处摆放，不挡路、不悬空出边
        const px = cx + (cPt.x - cx) * 0.42;
        const pz = cz + (cPt.z - cz) * 0.42;
        const ang = hashFloat(plinth.quadId, 3, seed, 823) * Math.PI * 2;
        props.push({
          kind: isSmallTree ? 'courtyard_tree' : 'potted_plant',
          pos: { x: px, y: plinth.height, z: pz },
          supportY: plinth.height,
          dir: { x: Math.cos(ang), y: 0, z: Math.sin(ang) },
          scale: 0.88 + hashFloat(plinth.quadId, 4, seed, 824) * 0.22,
          variant: Math.floor(hashFloat(plinth.quadId, 5, seed, 825) * 3),
        });
      }
    }

    // 3b. 河埠头石灯（50%）与外侧水面乌篷小船（50%）
    for (const we of plinth.waterEdges) {
      if (!we.hasDock) continue;
      const dx = we.b.x - we.a.x;
      const dz = we.b.z - we.a.z;
      const len = Math.hypot(dx, dz) || 1;
      const tx = dx / len;
      const tz = dz / len;

      // 石灯：立于河埠头一侧的台基边角内收 0.14 处
      if (!occupiedPlinthQuads.has(plinth.quadId) && hashChance(plinth.quadId, we.edgeIdx, seed, 0.5, 830)) {
        const side = hashChance(plinth.quadId, we.edgeIdx, seed, 0.5, 831) ? 0.14 : 0.86;
        const lx = we.a.x + dx * side - we.outward.x * 0.14;
        const lz = we.a.z + dz * side - we.outward.z * 0.14;
        props.push({
          kind: 'stone_lantern',
          pos: { x: lx, y: plinth.height, z: lz },
          supportY: plinth.height,
          dir: we.outward,
          scale: 0.94 + hashFloat(plinth.quadId, we.edgeIdx, seed, 832) * 0.12,
          variant: 0,
        });
      }

      // 乌篷小船：停泊在河埠头外侧水面（沿 outward 偏移 0.92，平行岸线）
      if (hashChance(plinth.quadId, we.edgeIdx, seed, 0.5, 840)) {
        const bx = (we.a.x + we.b.x) * 0.5 + we.outward.x * 0.92;
        const bz = (we.a.z + we.b.z) * 0.5 + we.outward.z * 0.92;
        const flip = hashChance(plinth.quadId, we.edgeIdx, seed, 0.5, 841) ? 1 : -1;
        props.push({
          kind: 'boat',
          pos: { x: bx, y: 0, z: bz },
          supportY: 0,
          dir: { x: tx * flip, y: 0, z: tz * flip },
          scale: 0.92 + hashFloat(plinth.quadId, we.edgeIdx, seed, 842) * 0.16,
          variant: Math.floor(hashFloat(plinth.quadId, we.edgeIdx, seed, 843) * 2),
        });
      }
    }
  }

  // 4) 露台（P4）角位偶生石绿盆栽（18% 概率，呼应原作露台绿植美学机制）
  for (const roof of skeleton.roofs) {
    if (roof.pClass !== 'P4' || !roof.cellQuads || roof.cellQuads.length === 0) continue;
    const baseY = roof.baseY ?? PLINTH_HEIGHT + roof.level * 1.05;
    if (!hashChance(roof.id, roof.level, seed, 0.22, 845)) continue;
    const cq = roof.cellQuads[0];
    const cx = (cq.corners[0].x + cq.corners[1].x + cq.corners[2].x + cq.corners[3].x) * 0.25;
    const cz = (cq.corners[0].z + cq.corners[1].z + cq.corners[2].z + cq.corners[3].z) * 0.25;
    const corner = cq.corners[Math.floor(hashFloat(roof.id, 1, seed, 846) * 4)];
    const px = cx + (corner.x - cx) * 0.45;
    const pz = cz + (corner.z - cz) * 0.45;
    props.push({
      kind: 'potted_plant',
      pos: { x: px, y: baseY, z: pz },
      supportY: baseY,
      dir: { x: 1, y: 0, z: 0 },
      scale: 0.86 + hashFloat(roof.id, 2, seed, 847) * 0.16,
      variant: Math.floor(hashFloat(roof.id, 3, seed, 848) * 3),
    });
  }

  // 5) 临街一层墙根：水缸、晾衣杆与木条凳（各约 8% 概率，严落台基面）
  for (const wall of skeleton.walls) {
    if (wall.level !== 1 || wall.kind !== 'exterior' || wall.facing !== 'street') continue;
    if (wall.opening === 'door' || wall.opening === 'shopfront') continue;
    const dx = wall.b.x - wall.a.x;
    const dz = wall.b.z - wall.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.72) continue;
    const roll = hashFloat(wall.id, wall.level, seed, 850);
    if (roll >= 0.16) continue; // 8% 水缸/晾衣杆 + 8% 木条凳

    const t = 0.28 + hashFloat(wall.id, 2, seed, 851) * 0.44;
    const offsetOut = roll < 0.08 ? 0.16 : 0.18;
    const px = wall.a.x + dx * t + wall.outward.x * offsetOut;
    const pz = wall.a.z + dz * t + wall.outward.z * offsetOut;
    const supportY = wall.a.y;

    let kind: LifePropKind;
    if (roll < 0.045) {
      kind = 'water_jar';
    } else if (roll < 0.08) {
      kind = 'drying_rack';
    } else {
      kind = 'bench';
    }

    props.push({
      kind,
      pos: { x: px, y: supportY, z: pz },
      supportY,
      dir: wall.outward,
      scale: 0.92 + hashFloat(wall.id, 3, seed, 852) * 0.14,
      variant: Math.floor(hashFloat(wall.id, 4, seed, 853) * 3),
    });
  }

  // 6) 屋脊栖息白鹭：全岛 1 到 3 只，落在真实屋脊高度上
  const ridgeRoofs = skeleton.roofs.filter(
    (r) => r.pClass !== 'P4' && r.ridge !== null,
  );
  if (ridgeRoofs.length > 0) {
    const targetCount = Math.min(
      ridgeRoofs.length,
      1 + Math.floor(hashFloat(ridgeRoofs.length, 9, seed, 860) * 3),
    );
    // 按确定性哈希对候选屋面排序，取前 targetCount 个
    const ranked = ridgeRoofs
      .map((r) => ({
        roof: r,
        score: hashFloat(r.id, r.level, seed, 861),
      }))
      .sort((a, b) => a.score - b.score);

    for (let i = 0; i < targetCount; i++) {
      const r = ranked[i].roof;
      const [ra, rb] = r.ridge!;
      const t = 0.25 + hashFloat(r.id, i, seed, 862) * 0.5;
      const ex = ra.x + (rb.x - ra.x) * t;
      const ez = ra.z + (rb.z - ra.z) * t;
      const ey = roofHeightAt(r, ex, ez) + 0.012;
      const rdx = rb.x - ra.x;
      const rdz = rb.z - ra.z;
      const rlen = Math.hypot(rdx, rdz) || 1;
      // 垂直于屋脊望向水面
      const flip = hashChance(r.id, i, seed, 0.5, 863) ? 1 : -1;
      props.push({
        kind: 'ridge_egret',
        pos: { x: ex, y: ey, z: ez },
        supportY: ey,
        dir: { x: (-rdz / rlen) * flip, y: 0, z: (rdx / rlen) * flip },
        scale: 0.95 + hashFloat(r.id, i, seed, 864) * 0.12,
        variant: i % 2,
      });
    }
  }

  return props;
}
