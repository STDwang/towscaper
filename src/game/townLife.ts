import { PLINTH_HEIGHT } from '../skeleton/constants';
import { hashFloat } from '../skeleton/hash';
import type { Plinth, Skeleton, Vec3, WallSegment } from '../skeleton/types';

/**
 * 江南活态市井系统（第一期 + 第二期人物活动，纯 TypeScript 零 Three.js 依赖，100% 确定性）：
 * - 动态门扇状态机：基于 skeleton.walls 自动提取一层 door / shopfront / backdoor，支持平滑推开与自动缓合；
 * - 街巷步道导航图（TownNavGraph）：连接所有空台基石街、门前踏步、河埠头、亭院与桥头，BFS 寻路绝不穿墙；
 * - 4 类江南人物身份：油纸伞书生（scholar）、挑担货郎（vendor）、提篮浣衣人（washer）、提灯夜行人（lantern_keeper）；
 * - 完整生活闭环：室内停留 -> 推门而出 -> 沿巷步行（距离驱动防滑步、迎面靠右避让、偶遇揖手交谈、落块回头围观）
 *   -> 河埠浣衣 / 铺前买卖 / 桥头看船 / 亭中避雨 -> 推门进屋（暮夜同步触发该户窗灯微亮）。
 */

export const MAX_ANIMATED_DOORS = 24;
export const MAX_TOWN_RESIDENTS = 8;

export const RESIDENT_STEPS_PER_UNIT = 7.4;
export const RESIDENT_AVOID_RADIUS = 0.68;
export const RESIDENT_AVOID_OFFSET = 0.14;
export const RESIDENT_GREET_RADIUS = 0.76;
export const RESIDENT_GREET_DURATION = 2.1;
export const RESIDENT_GAZE_RADIUS = 4.6;
export const RESIDENT_GAZE_DURATION = 1.8;

export type ResidentRole = 'scholar' | 'vendor' | 'washer' | 'lantern_keeper';

export type ActivityKind =
  | 'dock_wash'
  | 'dock_meet_boat'
  | 'shop_browse'
  | 'bridge_view'
  | 'pavilion_rest'
  | 'waterfront_stroll';

export type ResidentPhase =
  | 'indoors'
  | 'exiting_door'
  | 'walking'
  | 'greeting'
  | 'activity'
  | 'entering_door';

export interface DoorState {
  id: string;
  wallId: number;
  massId: number;
  opening: 'door' | 'shopfront' | 'backdoor';
  /** 门轴铰链世界坐标（底边齐 baseY） */
  hingePos: Vec3;
  /** 门洞中心坐标 */
  centerPos: Vec3;
  /** 朝外法线（单位向量） */
  outward: Vec3;
  /** 沿墙切线方向（单位向量） */
  right: Vec3;
  /** 门扇朝向角（atan2(outward.x, outward.z)） */
  baseYaw: number;
  width: number;
  height: number;
  /** 门外门槛落脚点 */
  thresholdPos: Vec3;
  /** 门内隐身点 */
  insidePos: Vec3;
  /** 关联最近的步道节点索引（-1 表示悬空或无路可达） */
  navNodeIdx: number;
  /** 当前开门角度（0 = 闭合，1.32 rad ≈ 75° 全开） */
  openAngle: number;
  /** 当前开门保持倒计时（秒） */
  holdTimer: number;
  /** 开门方向（+1 外开 / -1 内开） */
  swingSign: 1 | -1;
}

export interface NavNode {
  id: number;
  quadId: number;
  pos: Vec3;
  neighbors: number[];
  isWaterfront: boolean;
}

export interface ActivityPoi {
  id: string;
  kind: ActivityKind;
  pos: Vec3;
  faceYaw: number;
  navNodeIdx: number;
  dockId?: string;
}

export interface TownNavGraph {
  nodes: NavNode[];
  doors: DoorState[];
  pois: ActivityPoi[];
}

export interface ResidentEvent {
  type: 'enter_home' | 'exit_home' | 'dock_ripple';
  massId?: number;
  pos: Vec3;
}

export interface ResidentAgent {
  id: number;
  role: ResidentRole;
  phase: ResidentPhase;
  visible: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  /** 确定性外观染色变体 0..1 */
  tintVariant: number;
  /** 距离驱动的步态相位 */
  stridePhase: number;
  /** 0..1 行走动作强度 */
  walkWeight: number;
  /** 0..1 蹲身/俯身动作强度（河埠浣衣等） */
  crouchWeight: number;
  /** 0..1 撑伞开启权重（雨天必撑，晴天部分游人撑阳伞） */
  umbrellaOpen: number;
  /** 迎面避让侧移量 */
  sideOffset: number;
  /** 当前所在或所属门索引（-1 表示无门可进出，常驻街巷） */
  homeDoorIdx: number;
  targetDoorIdx: number;
  currentNodeIdx: number;
  path: Vec3[];
  pathCursor: number;
  speed: number;
  phaseTimer: number;
  activePoi: ActivityPoi | null;
  gazeTimer: number;
  gazeTargetX: number;
  gazeTargetZ: number;
  greetCooldown: number;
  greetTargetX: number;
  greetTargetZ: number;
  rippleTimer: number;
  /** 确定性步进计数器 */
  tripCount: number;
}

function wrapAngleDelta(target: number, current: number): number {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function plinthCenter(p: Plinth): Vec3 {
  const c = p.corners;
  return {
    x: (c[0]!.x + c[1]!.x + c[2]!.x + c[3]!.x) * 0.25,
    y: p.height,
    z: (c[0]!.z + c[1]!.z + c[2]!.z + c[3]!.z) * 0.25,
  };
}

function cornerKeyXZ(v: Vec3): string {
  return `${Math.round(v.x * 16)},${Math.round(v.z * 16)}`;
}

function findNearestNavNode(nodes: readonly NavNode[], x: number, z: number, maxDist: number): number {
  let best = -1;
  let bestDist = maxDist;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const d = Math.hypot(n.pos.x - x, n.pos.z - z);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

/**
 * 基于骨架构建确定性街巷步道图、可动门扇列表与语义活动锚点。
 */
export function buildTownNavGraph(skeleton: Skeleton): TownNavGraph {
  const houseFloorQuads = new Set<number>();
  for (const m of skeleton.masses) {
    for (const c of m.cells) {
      if (c.y === 1) houseFloorQuads.add(c.quadId);
    }
  }

  // 1. 收集所有可步行空台基作为步道节点
  const openPlinths = skeleton.plinths
    .filter((p) => !houseFloorQuads.has(p.quadId))
    .sort((a, b) => a.quadId - b.quadId);

  const nodes: NavNode[] = openPlinths.map((p, idx) => ({
    id: idx,
    quadId: p.quadId,
    pos: plinthCenter(p),
    neighbors: [],
    isWaterfront: p.waterEdges.length > 0,
  }));

  // 通过共享角点建立台基邻接关系（相邻台基至少共享 2 个角点）
  const cornerToNodes = new Map<string, number[]>();
  for (let i = 0; i < openPlinths.length; i++) {
    for (const corner of openPlinths[i]!.corners) {
      const key = cornerKeyXZ(corner);
      let list = cornerToNodes.get(key);
      if (!list) {
        list = [];
        cornerToNodes.set(key, list);
      }
      if (!list.includes(i)) list.push(i);
    }
  }

  const sharedCounts = new Map<string, number>();
  for (const list of cornerToNodes.values()) {
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = Math.min(list[i]!, list[j]!);
        const b = Math.max(list[i]!, list[j]!);
        const pairKey = `${a}:${b}`;
        sharedCounts.set(pairKey, (sharedCounts.get(pairKey) ?? 0) + 1);
      }
    }
  }

  for (const [pairKey, count] of sharedCounts.entries()) {
    if (count < 2) continue;
    const [aStr, bStr] = pairKey.split(':');
    const a = Number(aStr);
    const b = Number(bStr);
    nodes[a]!.neighbors.push(b);
    nodes[b]!.neighbors.push(a);
  }
  for (const n of nodes) {
    n.neighbors.sort((a, b) => a - b);
  }

  // 2. 提取所有一层门洞（door / shopfront / backdoor）生成动态门扇
  const doors: DoorState[] = [];
  const candidateWalls = skeleton.walls
    .filter(
      (w: WallSegment) =>
        w.level === 1 &&
        w.kind === 'exterior' &&
        (w.opening === 'door' || w.opening === 'shopfront' || w.opening === 'backdoor'),
    )
    .sort((a, b) => a.id - b.id);

  for (const w of candidateWalls) {
    if (doors.length >= MAX_ANIMATED_DOORS) break;
    const dx = w.b.x - w.a.x;
    const dz = w.b.z - w.a.z;
    const len = Math.hypot(dx, dz);
    if (len < 0.35) continue;
    const right: Vec3 = { x: dx / len, y: 0, z: dz / len };
    const outLen = Math.hypot(w.outward.x, w.outward.z) || 1;
    const outward: Vec3 = { x: w.outward.x / outLen, y: 0, z: w.outward.z / outLen };
    const midX = (w.a.x + w.b.x) * 0.5;
    const midZ = (w.a.z + w.b.z) * 0.5;
    const baseY = w.a.y;

    const width = w.opening === 'shopfront' ? Math.min(len * 0.52, 0.42) : 0.3;
    const height = w.opening === 'shopfront' ? Math.min(w.height * 0.66, 0.62) : 0.58;
    const surfaceOffset = 0.022;
    const centerPos: Vec3 = {
      x: midX + outward.x * surfaceOffset,
      y: baseY,
      z: midZ + outward.z * surfaceOffset,
    };
    // Three.js Euler(0, atan2(ox, oz), 0) 下局部 +X 为 (oz, 0, -ox)，以此定门轴确保门扇永居中对齐门框
    const localX: Vec3 = { x: outward.z, y: 0, z: -outward.x };
    const hingePos: Vec3 = {
      x: centerPos.x - localX.x * (width * 0.5),
      y: baseY,
      z: centerPos.z - localX.z * (width * 0.5),
    };
    const thresholdPos: Vec3 = {
      x: midX + outward.x * 0.32,
      y: Math.max(PLINTH_HEIGHT, baseY),
      z: midZ + outward.z * 0.32,
    };
    const insidePos: Vec3 = {
      x: midX - outward.x * 0.22,
      y: Math.max(PLINTH_HEIGHT, baseY),
      z: midZ - outward.z * 0.22,
    };
    const navNodeIdx = findNearestNavNode(nodes, thresholdPos.x, thresholdPos.z, 1.55);

    doors.push({
      id: `door_${w.id}`,
      wallId: w.id,
      massId: w.massId,
      opening: w.opening as 'door' | 'shopfront' | 'backdoor',
      hingePos,
      centerPos,
      outward,
      right,
      baseYaw: Math.atan2(outward.x, outward.z),
      width,
      height,
      thresholdPos,
      insidePos,
      navNodeIdx,
      openAngle: 0,
      holdTimer: 0,
      swingSign: w.opening === 'shopfront' ? 1 : -1,
    });
  }

  // 3. 提取场景语义活动锚点（河埠浣衣/候船、临街商铺、桥头看水、凉亭庭院、临水漫步）
  const pois: ActivityPoi[] = [];

  for (const f of skeleton.features) {
    if (f.kind === 'dock') {
      const navIdx = findNearestNavNode(nodes, f.pos.x, f.pos.z, 1.8);
      if (navIdx >= 0) {
        const nodePos = nodes[navIdx]!.pos;
        const dirLen = Math.hypot(f.dir.x, f.dir.z) || 1;
        const nx = f.dir.x / dirLen;
        const nz = f.dir.z / dirLen;
        pois.push({
          id: `poi_dock_${f.id}`,
          kind: 'dock_wash',
          pos: {
            x: nodePos.x * 0.45 + f.pos.x * 0.55 - nx * 0.08,
            y: nodePos.y,
            z: nodePos.z * 0.45 + f.pos.z * 0.55 - nz * 0.08,
          },
          faceYaw: Math.atan2(nx, nz),
          navNodeIdx: navIdx,
          dockId: `dock_${f.id}`,
        });
      }
    } else if (f.kind === 'pavilion' || f.kind === 'courtyard_yard') {
      const navIdx = findNearestNavNode(nodes, f.pos.x, f.pos.z, 2.0);
      if (navIdx >= 0) {
        const nodePos = nodes[navIdx]!.pos;
        pois.push({
          id: `poi_pav_${f.id}`,
          kind: 'pavilion_rest',
          pos: { x: nodePos.x, y: nodePos.y, z: nodePos.z },
          faceYaw: Math.atan2(f.pos.x - nodePos.x, f.pos.z - nodePos.z),
          navNodeIdx: navIdx,
        });
      }
    }
  }

  for (const d of doors) {
    if (d.opening === 'shopfront' && d.navNodeIdx >= 0) {
      pois.push({
        id: `poi_shop_${d.wallId}`,
        kind: 'shop_browse',
        pos: {
          x: d.thresholdPos.x + d.outward.x * 0.14,
          y: d.thresholdPos.y,
          z: d.thresholdPos.z + d.outward.z * 0.14,
        },
        faceYaw: Math.atan2(-d.outward.x, -d.outward.z),
        navNodeIdx: d.navNodeIdx,
      });
    }
  }

  for (const sup of skeleton.supports) {
    if (sup.kind === 'arch_bridge' || sup.kind === 'street_arch') {
      const navIdx = findNearestNavNode(nodes, sup.bottomPos.x, sup.bottomPos.z, 2.2);
      if (navIdx >= 0) {
        const nodePos = nodes[navIdx]!.pos;
        pois.push({
          id: `poi_bridge_${sup.id}`,
          kind: 'bridge_view',
          pos: { x: nodePos.x, y: nodePos.y, z: nodePos.z },
          faceYaw: Math.atan2(sup.bottomPos.x - nodePos.x, sup.bottomPos.z - nodePos.z),
          navNodeIdx: navIdx,
        });
      }
    }
  }

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    if (!n.isWaterfront) continue;
    const p = openPlinths[i]!;
    const we = p.waterEdges[0];
    if (!we) continue;
    pois.push({
      id: `poi_water_${n.quadId}`,
      kind: 'waterfront_stroll',
      pos: { x: n.pos.x, y: n.pos.y, z: n.pos.z },
      faceYaw: Math.atan2(we.outward.x, we.outward.z),
      navNodeIdx: i,
    });
  }

  return { nodes, doors, pois };
}

/**
 * 在步道导航图上执行确定性 BFS 最短路径搜索。
 */
export function findNavPath(graph: TownNavGraph, startIdx: number, goalIdx: number): number[] | null {
  if (startIdx < 0 || goalIdx < 0 || startIdx >= graph.nodes.length || goalIdx >= graph.nodes.length) {
    return null;
  }
  if (startIdx === goalIdx) return [startIdx];

  const parent = new Int32Array(graph.nodes.length);
  parent.fill(-1);
  const visited = new Uint8Array(graph.nodes.length);
  const queue: number[] = [startIdx];
  visited[startIdx] = 1;

  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++]!;
    const nbrs = graph.nodes[cur]!.neighbors;
    for (let i = 0; i < nbrs.length; i++) {
      const next = nbrs[i]!;
      if (visited[next]) continue;
      visited[next] = 1;
      parent[next] = cur;
      if (next === goalIdx) {
        const path: number[] = [goalIdx];
        let p = cur;
        while (p !== -1) {
          path.push(p);
          p = parent[p]!;
        }
        path.reverse();
        return path;
      }
      queue.push(next);
    }
  }
  return null;
}

const ROLE_ROTATION: readonly ResidentRole[] = ['scholar', 'vendor', 'washer', 'lantern_keeper'];

export class TownLifeSimulator {
  private graph: TownNavGraph = { nodes: [], doors: [], pois: [] };
  private residents: ResidentAgent[] = [];
  private seed = 20260417;
  private dockedDockIds = new Set<string>();
  private pendingEvents: ResidentEvent[] = [];

  public rebuild(skeleton: Skeleton): void {
    this.seed = skeleton.seed;
    this.graph = buildTownNavGraph(skeleton);
    this.residents = [];
    this.pendingEvents = [];

    if (this.graph.nodes.length === 0) return;

    const reachableDoors = this.graph.doors
      .map((d, idx) => ({ d, idx }))
      .filter((item) => item.d.navNodeIdx >= 0);

    // 按聚落规模自然伸缩居民数（小村落 2 人，大水乡最多 8 人）
    const desiredCount = Math.min(
      MAX_TOWN_RESIDENTS,
      Math.max(
        this.graph.nodes.length >= 2 ? 2 : 1,
        Math.floor(this.graph.nodes.length / 3) + Math.min(3, reachableDoors.length),
      ),
    );

    const hasDock = this.graph.pois.some((p) => p.kind === 'dock_wash');
    const hasShop = this.graph.pois.some((p) => p.kind === 'shop_browse');

    for (let i = 0; i < desiredCount; i++) {
      let role: ResidentRole = ROLE_ROTATION[i % ROLE_ROTATION.length]!;
      if (role === 'washer' && !hasDock) role = 'scholar';
      if (role === 'vendor' && !hasShop && !hasDock) role = 'scholar';

      const homeDoor = reachableDoors.length > 0 ? reachableDoors[i % reachableDoors.length]! : null;
      const startNodeIdx = homeDoor
        ? homeDoor.d.navNodeIdx
        : Math.floor(hashFloat(this.seed, i, 71, 3) * this.graph.nodes.length) % this.graph.nodes.length;
      const startNode = this.graph.nodes[startNodeIdx]!;

      // 前一半居民开局即在街巷中漫步，其余从宅内稍后推门走出，避免开局空街
      const startsIndoors = homeDoor !== null && i >= Math.ceil(desiredCount * 0.6);
      const startPos = startsIndoors ? homeDoor!.d.insidePos : startNode.pos;
      const agent: ResidentAgent = {
        id: i,
        role,
        phase: startsIndoors ? 'indoors' : 'walking',
        visible: !startsIndoors,
        x: startPos.x,
        y: startPos.y,
        z: startPos.z,
        yaw: homeDoor ? homeDoor.d.baseYaw : hashFloat(this.seed, i, 19, 7) * Math.PI * 2,
        scale: 0.94 + hashFloat(this.seed, i, 37, 11) * 0.14,
        tintVariant: hashFloat(this.seed, i, 53, 17),
        stridePhase: hashFloat(this.seed, i, 29, 5) * Math.PI * 2,
        walkWeight: startsIndoors ? 0 : 1,
        crouchWeight: 0,
        umbrellaOpen: role === 'scholar' ? 1 : 0,
        sideOffset: 0,
        homeDoorIdx: homeDoor ? homeDoor.idx : -1,
        targetDoorIdx: -1,
        currentNodeIdx: startNodeIdx,
        path: [],
        pathCursor: 0,
        speed: role === 'vendor' ? 0.56 : role === 'washer' ? 0.44 : 0.48,
        phaseTimer: startsIndoors ? 1.5 + hashFloat(this.seed, i, 83, 13) * 5.0 : 0,
        activePoi: null,
        gazeTimer: 0,
        gazeTargetX: startPos.x,
        gazeTargetZ: startPos.z,
        greetCooldown: 3.0 + i * 0.9,
        greetTargetX: startPos.x,
        greetTargetZ: startPos.z,
        rippleTimer: 0,
        tripCount: 0,
      };

      if (!startsIndoors) {
        this.assignNextDestination(agent, 0.2, 0.1);
      }
      this.residents.push(agent);
    }
  }

  public setDockedDocks(dockIds: ReadonlySet<string>): void {
    this.dockedDockIds = new Set(dockIds);
  }

  public getGraph(): TownNavGraph {
    return this.graph;
  }

  public getDoors(): readonly DoorState[] {
    return this.graph.doors;
  }

  public getResidents(): readonly ResidentAgent[] {
    return this.residents;
  }

  public drainEvents(): ResidentEvent[] {
    if (this.pendingEvents.length === 0) return [];
    const copy = this.pendingEvents;
    this.pendingEvents = [];
    return copy;
  }

  public notifyPlacement(pos: Vec3, radius = RESIDENT_GAZE_RADIUS): number {
    let reacted = 0;
    for (const r of this.residents) {
      if (!r.visible || r.phase === 'indoors' || r.phase === 'entering_door' || r.phase === 'exiting_door') {
        continue;
      }
      if (Math.hypot(r.x - pos.x, r.z - pos.z) <= radius) {
        r.gazeTimer = RESIDENT_GAZE_DURATION;
        r.gazeTargetX = pos.x;
        r.gazeTargetZ = pos.z;
        reacted++;
      }
    }
    return reacted;
  }

  private requestDoorOpen(doorIdx: number, holdSec = 2.0): void {
    const door = this.graph.doors[doorIdx];
    if (!door) return;
    door.holdTimer = Math.max(door.holdTimer, holdSec);
  }

  private assignNextDestination(agent: ResidentAgent, timeOfDay: number, rainIntensity: number): void {
    agent.tripCount++;
    const roll = hashFloat(this.seed, agent.id * 31 + agent.tripCount, 101, 23);
    const isDuskOrNight = timeOfDay >= 0.56;

    // 1. 暮夜或完成一轮户外活动后，有较高概率推门回宅（或串门拜访另一户建筑）
    const reachableDoors = this.graph.doors
      .map((d, idx) => ({ d, idx }))
      .filter((item) => item.d.navNodeIdx >= 0);

    const wantsDoor =
      reachableDoors.length > 0 &&
      (isDuskOrNight
        ? agent.role === 'lantern_keeper'
          ? roll < 0.35
          : roll < 0.72
        : rainIntensity > 0.65
          ? roll < 0.58
          : roll < 0.42);

    if (wantsDoor) {
      // 优先从可达的门里选一扇不同于当前脚下的门，实现「进出不同建筑」
      const sortedCandidates = reachableDoors
        .map((item) => ({
          ...item,
          score: hashFloat(this.seed, agent.id * 17 + agent.tripCount * 7, item.idx, 41),
        }))
        .sort((a, b) => a.score - b.score);

      for (const cand of sortedCandidates) {
        const navIds = findNavPath(this.graph, agent.currentNodeIdx, cand.d.navNodeIdx);
        if (!navIds) continue;
        if (navIds.length === 1 && cand.idx === agent.homeDoorIdx && sortedCandidates.length > 1) {
          continue;
        }
        const pts: Vec3[] = navIds.map((nid) => ({ ...this.graph.nodes[nid]!.pos }));
        pts.push({ ...cand.d.thresholdPos });
        agent.path = pts;
        agent.pathCursor = 0;
        agent.targetDoorIdx = cand.idx;
        agent.activePoi = null;
        agent.phase = 'walking';
        return;
      }
    }

    // 2. 选择最契合当前角色与船只停靠状态的语义活动锚点（POI）
    const preferredKinds = this.getPreferredPoisForRole(agent.role);
    const scoredPois: Array<{ poi: ActivityPoi; priority: number }> = [];

    for (let i = 0; i < this.graph.pois.length; i++) {
      const poi = this.graph.pois[i]!;
      const navIds = findNavPath(this.graph, agent.currentNodeIdx, poi.navNodeIdx);
      if (!navIds) continue;
      let priority = preferredKinds.includes(poi.kind) ? 2.0 : 0.6;
      // 若该河埠头正有乌篷船靠岸，大幅提高货郎/书生/阿婆前往河埠迎客装卸的意愿
      if (poi.dockId && this.dockedDockIds.has(poi.dockId)) {
        priority += 2.6;
      }
      if (agent.activePoi && agent.activePoi.id === poi.id) {
        priority -= 1.4;
      }
      priority += hashFloat(this.seed, agent.id * 13 + agent.tripCount, i, 67) * 0.9;
      scoredPois.push({ poi, priority });
    }

    scoredPois.sort((a, b) => b.priority - a.priority);
    if (scoredPois.length > 0) {
      const picked = scoredPois[0]!.poi;
      const navIds = findNavPath(this.graph, agent.currentNodeIdx, picked.navNodeIdx)!;
      const pts: Vec3[] = navIds.map((nid) => ({ ...this.graph.nodes[nid]!.pos }));
      pts.push({ ...picked.pos });
      agent.path = pts;
      agent.pathCursor = 0;
      agent.targetDoorIdx = -1;
      agent.activePoi = picked;
      agent.phase = 'walking';
      return;
    }

    // 3. 兜底：在相邻台基间自由散步
    const curNode = this.graph.nodes[agent.currentNodeIdx];
    if (curNode && curNode.neighbors.length > 0) {
      const pickIdx =
        curNode.neighbors[
          Math.floor(hashFloat(this.seed, agent.id, agent.tripCount, 91) * curNode.neighbors.length)
        ]!;
      agent.path = [{ ...this.graph.nodes[pickIdx]!.pos }];
      agent.pathCursor = 0;
      agent.targetDoorIdx = -1;
      agent.activePoi = null;
      agent.phase = 'walking';
    } else {
      agent.phase = 'activity';
      agent.phaseTimer = 3.5;
    }
  }

  private getPreferredPoisForRole(role: ResidentRole): ActivityKind[] {
    switch (role) {
      case 'vendor':
        return ['shop_browse', 'dock_wash', 'dock_meet_boat'];
      case 'washer':
        return ['dock_wash', 'waterfront_stroll'];
      case 'lantern_keeper':
        return ['bridge_view', 'waterfront_stroll', 'shop_browse'];
      case 'scholar':
      default:
        return ['bridge_view', 'pavilion_rest', 'waterfront_stroll', 'shop_browse'];
    }
  }

  public step(dt: number, timeOfDay = 0.2, rainIntensity = 0.1): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));
    if (safeDt <= 0) return;

    // 1. 更新所有动态门扇平滑开合
    const doorEase = 1 - Math.exp(-7.5 * safeDt);
    for (const door of this.graph.doors) {
      if (door.holdTimer > 0) {
        door.holdTimer = Math.max(0, door.holdTimer - safeDt);
      }
      const targetAngle = door.holdTimer > 0 ? 1.32 : 0;
      door.openAngle += (targetAngle - door.openAngle) * doorEase;
      if (Math.abs(door.openAngle) < 0.002 && targetAngle === 0) {
        door.openAngle = 0;
      }
    }

    if (this.residents.length === 0) return;

    // 2. 计算行人间迎面避让与偶遇交谈
    const targetSide = new Float32Array(this.residents.length);
    for (let i = 0; i < this.residents.length; i++) {
      const a = this.residents[i]!;
      if (!a.visible || a.phase !== 'walking' || a.gazeTimer > 0) continue;
      for (let j = i + 1; j < this.residents.length; j++) {
        const b = this.residents[j]!;
        if (!b.visible || b.phase !== 'walking' || b.gazeTimer > 0) continue;
        const dist = Math.hypot(b.x - a.x, b.z - a.z);
        if (dist < RESIDENT_AVOID_RADIUS) {
          const prox = 1 - dist / RESIDENT_AVOID_RADIUS;
          targetSide[i] = Math.min(RESIDENT_AVOID_OFFSET, targetSide[i]! + RESIDENT_AVOID_OFFSET * prox);
          targetSide[j] = Math.min(RESIDENT_AVOID_OFFSET, targetSide[j]! + RESIDENT_AVOID_OFFSET * prox);
        }
        // 两位居民相遇且冷却结束时，停步揖手小叙 2.1 秒
        if (
          dist < RESIDENT_GREET_RADIUS &&
          dist > 0.28 &&
          a.greetCooldown <= 0 &&
          b.greetCooldown <= 0 &&
          hashFloat(this.seed, a.id * 11 + a.tripCount, b.id, 131) < 0.35
        ) {
          a.phase = 'greeting';
          b.phase = 'greeting';
          a.phaseTimer = RESIDENT_GREET_DURATION;
          b.phaseTimer = RESIDENT_GREET_DURATION;
          a.greetTargetX = b.x;
          a.greetTargetZ = b.z;
          b.greetTargetX = a.x;
          b.greetTargetZ = a.z;
          a.greetCooldown = 14.0;
          b.greetCooldown = 14.0;
        }
      }
    }

    const turnEase = 1 - Math.exp(-8.0 * safeDt);
    const sideEase = 1 - Math.exp(-6.0 * safeDt);
    const isNight = timeOfDay >= 0.56;

    // 3. 更新每位居民状态机
    for (let i = 0; i < this.residents.length; i++) {
      const r = this.residents[i]!;
      r.greetCooldown = Math.max(0, r.greetCooldown - safeDt);
      r.sideOffset += (targetSide[i]! - r.sideOffset) * sideEase;

      // 晴收伞、雨撑伞（部分书生晴天也撑阳伞，视觉更灵动）
      const wantsUmbrella =
        r.role === 'scholar' && (rainIntensity > 0.08 || r.tintVariant > 0.45);
      const targetUmb = wantsUmbrella ? 1 : 0;
      r.umbrellaOpen += (targetUmb - r.umbrellaOpen) * Math.min(1, safeDt * 4.5);

      if (r.phase === 'indoors') {
        r.visible = false;
        r.walkWeight = 0;
        r.crouchWeight = 0;
        // 夜晚非提灯居民更久地留在温暖室内
        const indoorRate = isNight && r.role !== 'lantern_keeper' ? 0.35 : 1.0;
        r.phaseTimer -= safeDt * indoorRate;
        if (r.phaseTimer <= 0) {
          const door = this.graph.doors[r.homeDoorIdx];
          if (door && door.navNodeIdx >= 0) {
            this.requestDoorOpen(r.homeDoorIdx, 2.2);
            r.x = door.insidePos.x;
            r.y = door.insidePos.y;
            r.z = door.insidePos.z;
            r.yaw = door.baseYaw;
            r.visible = true;
            r.phase = 'exiting_door';
            r.phaseTimer = 1.05;
            this.pendingEvents.push({
              type: 'exit_home',
              massId: door.massId,
              pos: { ...door.centerPos },
            });
          } else {
            r.visible = true;
            r.phase = 'walking';
            this.assignNextDestination(r, timeOfDay, rainIntensity);
          }
        }
        continue;
      }

      if (r.phase === 'exiting_door') {
        const door = this.graph.doors[r.homeDoorIdx];
        if (!door) {
          r.phase = 'walking';
          continue;
        }
        this.requestDoorOpen(r.homeDoorIdx, 0.9);
        const prevX = r.x;
        const prevZ = r.z;
        const t = Math.min(1, 1 - r.phaseTimer / 1.05);
        const eased = t * t * (3 - 2 * t);
        r.x = door.insidePos.x + (door.thresholdPos.x - door.insidePos.x) * eased;
        r.y = door.thresholdPos.y;
        r.z = door.insidePos.z + (door.thresholdPos.z - door.insidePos.z) * eased;
        r.yaw += wrapAngleDelta(door.baseYaw, r.yaw) * turnEase;
        const stepDist = Math.hypot(r.x - prevX, r.z - prevZ);
        r.stridePhase += stepDist * RESIDENT_STEPS_PER_UNIT;
        r.walkWeight = stepDist > 0.0004 ? 1 : 0;
        r.phaseTimer -= safeDt;
        if (r.phaseTimer <= 0) {
          r.currentNodeIdx = door.navNodeIdx;
          this.assignNextDestination(r, timeOfDay, rainIntensity);
        }
        continue;
      }

      if (r.phase === 'entering_door') {
        const door = this.graph.doors[r.targetDoorIdx];
        if (!door) {
          r.phase = 'walking';
          continue;
        }
        this.requestDoorOpen(r.targetDoorIdx, 0.8);
        const prevX = r.x;
        const prevZ = r.z;
        const enterYaw = Math.atan2(-door.outward.x, -door.outward.z);
        const t = Math.min(1, 1 - r.phaseTimer / 1.05);
        const eased = t * t * (3 - 2 * t);
        r.x = door.thresholdPos.x + (door.insidePos.x - door.thresholdPos.x) * eased;
        r.y = door.thresholdPos.y;
        r.z = door.thresholdPos.z + (door.insidePos.z - door.thresholdPos.z) * eased;
        r.yaw += wrapAngleDelta(enterYaw, r.yaw) * turnEase;
        const stepDist = Math.hypot(r.x - prevX, r.z - prevZ);
        r.stridePhase += stepDist * RESIDENT_STEPS_PER_UNIT;
        r.walkWeight = stepDist > 0.0004 ? 1 : 0;
        r.phaseTimer -= safeDt;
        if (r.phaseTimer <= 0) {
          r.homeDoorIdx = r.targetDoorIdx;
          r.targetDoorIdx = -1;
          r.phase = 'indoors';
          r.visible = false;
          r.walkWeight = 0;
          r.phaseTimer = 4.5 + hashFloat(this.seed, r.id, r.tripCount, 149) * 6.5;
          this.pendingEvents.push({
            type: 'enter_home',
            massId: door.massId,
            pos: { ...door.centerPos },
          });
        }
        continue;
      }

      // 落块回头围观优先于步行与日常活动
      if (r.gazeTimer > 0) {
        r.gazeTimer = Math.max(0, r.gazeTimer - safeDt);
        r.walkWeight = 0;
        r.crouchWeight = Math.max(0, r.crouchWeight - safeDt * 4);
        const lookYaw = Math.atan2(r.gazeTargetX - r.x, r.gazeTargetZ - r.z);
        r.yaw += wrapAngleDelta(lookYaw, r.yaw) * turnEase;
        continue;
      }

      if (r.phase === 'greeting') {
        r.walkWeight = 0;
        r.crouchWeight = Math.max(0, r.crouchWeight - safeDt * 4);
        const lookYaw = Math.atan2(r.greetTargetX - r.x, r.greetTargetZ - r.z);
        r.yaw += wrapAngleDelta(lookYaw, r.yaw) * turnEase;
        r.phaseTimer -= safeDt;
        if (r.phaseTimer <= 0) {
          r.phase = 'walking';
        }
        continue;
      }

      if (r.phase === 'activity') {
        r.walkWeight = 0;
        const poi = r.activePoi;
        if (poi) {
          r.yaw += wrapAngleDelta(poi.faceYaw, r.yaw) * turnEase;
        }
        const isWashing = poi?.kind === 'dock_wash' && r.role === 'washer';
        const targetCrouch = isWashing ? 1 : 0;
        r.crouchWeight += (targetCrouch - r.crouchWeight) * Math.min(1, safeDt * 5);
        if (isWashing) {
          r.rippleTimer -= safeDt;
          if (r.rippleTimer <= 0) {
            r.rippleTimer = 1.45;
            this.pendingEvents.push({
              type: 'dock_ripple',
              pos: {
                x: r.x + Math.sin(r.yaw) * 0.32,
                y: 0,
                z: r.z + Math.cos(r.yaw) * 0.32,
              },
            });
          }
        }
        r.phaseTimer -= safeDt;
        if (r.phaseTimer <= 0) {
          r.crouchWeight = 0;
          this.assignNextDestination(r, timeOfDay, rainIntensity);
        }
        continue;
      }

      // phase === 'walking'
      r.crouchWeight = Math.max(0, r.crouchWeight - safeDt * 5);
      if (r.pathCursor >= r.path.length) {
        if (r.targetDoorIdx >= 0 && this.graph.doors[r.targetDoorIdx]) {
          this.requestDoorOpen(r.targetDoorIdx, 2.2);
          r.phase = 'entering_door';
          r.phaseTimer = 1.05;
        } else {
          r.phase = 'activity';
          r.phaseTimer = 4.2 + hashFloat(this.seed, r.id, r.tripCount, 173) * 4.8;
          r.rippleTimer = 0.5;
        }
        r.walkWeight = 0;
        continue;
      }

      const wp = r.path[r.pathCursor]!;
      const dx = wp.x - r.x;
      const dz = wp.z - r.z;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.09) {
        r.pathCursor++;
        const nearNode = findNearestNavNode(this.graph.nodes, r.x, r.z, 1.4);
        if (nearNode >= 0) r.currentNodeIdx = nearNode;
        continue;
      }

      const targetYaw = Math.atan2(dx, dz);
      const yawDiff = Math.abs(wrapAngleDelta(targetYaw, r.yaw));
      r.yaw += wrapAngleDelta(targetYaw, r.yaw) * turnEase;

      // 偏差 > 60° 时先原地转正，避免斜向滑步
      if (yawDiff > 1.05) {
        r.walkWeight = 0;
        continue;
      }

      const prevX = r.x;
      const prevZ = r.z;
      const moveStep = Math.min(dist, r.speed * safeDt);
      const rightX = Math.cos(targetYaw);
      const rightZ = -Math.sin(targetYaw);
      r.x += (dx / dist) * moveStep + rightX * r.sideOffset * safeDt * 1.4;
      r.z += (dz / dist) * moveStep + rightZ * r.sideOffset * safeDt * 1.4;
      r.y = wp.y;

      const moved = Math.hypot(r.x - prevX, r.z - prevZ);
      r.stridePhase += moved * RESIDENT_STEPS_PER_UNIT;
      r.walkWeight = moved > 0.0004 ? 1 : 0;
    }
  }
}
