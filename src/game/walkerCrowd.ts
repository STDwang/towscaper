import type { Skeleton, Vec3 } from '../skeleton/types';
import { sampleWalkerPath, type WalkerPath } from '../skeleton/wildlife';

/**
 * 江南街巷行人防滑步、迎面避让、落块回头围观与「归家亮灯」在室计数
 * （移植自 littlecity.io src/life/people/walk.ts + crowd.ts + dusk/occupancy.ts，纯逻辑零 Three.js 依赖）：
 * - 步态相位按真实移动距离（`STEPS_PER_UNIT`）累加，驻足或掉头时绝不原地滑步；
 * - 两位油纸伞行人迎面相距 `< 0.72` 时自动靠右错身避让；
 * - 新块落在 4.6 单位内时，附近行人驻足 1.75s 并平滑转身仰望新筑屋宇，随后继续漫步；
 * - 暮/夜统计归家居民，输出每个体块的在室状态以联动窗灯叙事。
 */

export const WALKER_STEPS_PER_UNIT = 7.2;
export const WALKER_AVOID_RADIUS = 0.72;
export const WALKER_AVOID_OFFSET = 0.16;
export const WALKER_GAZE_RADIUS = 4.6;
export const WALKER_GAZE_DURATION_SEC = 1.75;

export interface WalkerAgentState {
  id: number;
  route: WalkerPath;
  /** 沿路径累计行进的逻辑时间（停步围观时暂停增长，避免瞬移） */
  routeClock: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  /** 距离驱动的步态相位（不随时间空转） */
  stridePhase: number;
  /** 0..1 当前迈步权重（驻足围观或原地转向时为 0） */
  walking: number;
  /** 迎面错身侧移量（世界单位） */
  sideOffset: number;
  /** 驻足围观剩余时长（秒） */
  gazeTimer: number;
  gazeTargetX: number;
  gazeTargetZ: number;
  /** 0..1 当前抬头/斜伞好奇姿态权重 */
  gazeWeight: number;
}

function wrapAngleDelta(target: number, current: number): number {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export class WalkerCrowdSimulator {
  private agents: WalkerAgentState[] = [];

  public setRoutes(routes: readonly WalkerPath[]): void {
    this.agents = routes.map((route, id) => {
      const p = sampleWalkerPath(route, 0);
      return {
        id,
        route,
        routeClock: 0,
        x: p.pos.x,
        y: p.pos.y,
        z: p.pos.z,
        yaw: p.heading,
        stridePhase: 0,
        walking: p.walking,
        sideOffset: 0,
        gazeTimer: 0,
        gazeTargetX: p.pos.x,
        gazeTargetZ: p.pos.z,
        gazeWeight: 0,
      };
    });
  }

  public getAgents(): readonly WalkerAgentState[] {
    return this.agents;
  }

  /**
   * 落块反馈链联动：4.6 单位内的油纸伞行人停步转身张望新块，返回触发围观的人数。
   */
  public notifyPlacement(pos: Vec3, radius = WALKER_GAZE_RADIUS): number {
    let reacted = 0;
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i]!;
      const dist = Math.hypot(a.x - pos.x, a.z - pos.z);
      if (dist <= radius) {
        a.gazeTimer = WALKER_GAZE_DURATION_SEC;
        a.gazeTargetX = pos.x;
        a.gazeTargetZ = pos.z;
        reacted++;
      }
    }
    return reacted;
  }

  public step(dt: number): readonly WalkerAgentState[] {
    const safeDt = Math.min(0.1, Math.max(0, dt));
    if (safeDt <= 0 || this.agents.length === 0) return this.agents;

    // 1. 先计算迎面避让目标侧移量（靠右错身）
    const targetSide = new Float32Array(this.agents.length);
    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i]!;
      for (let j = i + 1; j < this.agents.length; j++) {
        const b = this.agents[j]!;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const dist = Math.hypot(dx, dz);
        if (dist < WALKER_AVOID_RADIUS) {
          const proximity = 1 - dist / WALKER_AVOID_RADIUS;
          targetSide[i] = Math.min(WALKER_AVOID_OFFSET, targetSide[i]! + WALKER_AVOID_OFFSET * proximity);
          targetSide[j] = Math.min(WALKER_AVOID_OFFSET, targetSide[j]! + WALKER_AVOID_OFFSET * proximity);
        }
      }
    }

    // 2. 更新每位行人的位移、转身与按距离推进的步态
    const turnEase = 1 - Math.exp(-8.5 * safeDt);
    const sideEase = 1 - Math.exp(-6.0 * safeDt);

    for (let i = 0; i < this.agents.length; i++) {
      const a = this.agents[i]!;
      a.sideOffset += (targetSide[i]! - a.sideOffset) * sideEase;

      if (a.gazeTimer > 0) {
        a.gazeTimer = Math.max(0, a.gazeTimer - safeDt);
        a.gazeWeight = Math.min(1, a.gazeWeight + safeDt * 5.0);
        a.walking = 0;
        const lookYaw = Math.atan2(a.gazeTargetX - a.x, a.gazeTargetZ - a.z);
        a.yaw += wrapAngleDelta(lookYaw, a.yaw) * turnEase;
        // 停步围观时 stridePhase 严格冻结，绝不原地滑步
        continue;
      }

      a.gazeWeight = Math.max(0, a.gazeWeight - safeDt * 4.0);
      const prevX = a.x;
      const prevZ = a.z;

      // 先朝路径方向转身：偏差超过 55° 时先原地转正再迈步
      const desiredSample = sampleWalkerPath(a.route, a.routeClock + safeDt);
      const angleDiff = Math.abs(wrapAngleDelta(desiredSample.heading, a.yaw));
      if (angleDiff > 0.96) {
        a.walking = 0;
        a.yaw += wrapAngleDelta(desiredSample.heading, a.yaw) * turnEase;
        continue;
      }

      a.routeClock += safeDt;
      const sample = sampleWalkerPath(a.route, a.routeClock);
      const rightX = Math.cos(sample.heading);
      const rightZ = -Math.sin(sample.heading);

      a.x = sample.pos.x + rightX * a.sideOffset;
      a.y = sample.pos.y;
      a.z = sample.pos.z + rightZ * a.sideOffset;
      a.yaw += wrapAngleDelta(sample.heading, a.yaw) * turnEase;

      const movedDist = Math.hypot(a.x - prevX, a.z - prevZ);
      a.stridePhase += movedDist * WALKER_STEPS_PER_UNIT;
      a.walking = movedDist > 0.0005 ? sample.walking : 0;
    }

    return this.agents;
  }
}

export interface HomeOccupancySnapshot {
  totalHomes: number;
  occupiedHomes: number;
  residentsIndoors: number;
  litMassIds: number[];
}

/**
 * 确定性「归家亮灯」在室统计：
 * 白昼行人多在街巷漫步，暮色渐深时按确定性归家节奏陆续返宅，使邻屋依次亮起暖灯。
 */
export function evaluateHomeOccupancy(
  skeleton: Skeleton,
  timeOfDay: number,
  outdoorWalkers: number,
): HomeOccupancySnapshot {
  const houseMasses = skeleton.masses.filter((m) => m.cells.some((c) => c.y >= 1));
  if (houseMasses.length === 0) {
    return { totalHomes: 0, occupiedHomes: 0, residentsIndoors: 0, litMassIds: [] };
  }

  const duskProgress = Math.max(0, Math.min(1, (timeOfDay - 0.52) / 0.44));
  const litMassIds: number[] = [];
  let residentsIndoors = 0;

  for (let i = 0; i < houseMasses.length; i++) {
    const mass = houseMasses[i]!;
    // 确定性归家阈值（0.12..0.86），使每户在暮色不同节点陆续归家亮灯
    const hash = Math.abs(Math.imul(mass.id * 2654435761 + skeleton.seed, 1597334677)) % 1000;
    const threshold = 0.12 + (hash / 1000) * 0.74;
    if (duskProgress >= threshold) {
      litMassIds.push(mass.id);
      residentsIndoors += Math.max(1, Math.min(3, Math.ceil(mass.cells.length / 4)));
    }
  }

  // 街上仍在漫步的行人会从总在室人数中扣除
  residentsIndoors = Math.max(litMassIds.length, residentsIndoors - Math.min(outdoorWalkers, litMassIds.length));

  return {
    totalHomes: houseMasses.length,
    occupiedHomes: litMassIds.length,
    residentsIndoors,
    litMassIds,
  };
}
