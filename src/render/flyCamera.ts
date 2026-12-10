import type { VoxelGrid } from '../game/gridLogic';
import type { IrregularQuadGrid } from '../game/types';
import { LAYER_HEIGHT, PLINTH_HEIGHT } from '../skeleton/constants';

/**
 * 「入画漫游」街巷飞行视角纯数学核心（移植自 littlecity.io src/fly/ + src/render/eyecam.ts，无 Three.js/DOM 依赖）：
 * - 响应窄屏/竖屏自动放大垂直视场角（`computeFlyFov`）避免望远镜管窥感；
 * - 从当前骨架体素构建轻量碰撞盒（`FlySolidMap`），保证镜头不穿墙、不入水下；
 * - 支持 WASD / 方向键漫游、Q/E 或 Space/Shift 升降、鼠标拖拽环顾与 Dolly-Zoom 平滑进出。
 */

export const FLY_FOV_MIN = 52;
export const FLY_FOV_MAX = 82;
export const FLY_ACROSS_MIN_DEG = 52;
export const FLY_WATER_FLOOR_Y = 0.52;
export const FLY_CEILING_Y = 18.0;
export const FLY_COLLISION_RADIUS = 0.34;
export const FLY_MOVE_SPEED = 4.6;
export const FLY_FAST_MULTIPLIER = 2.0;

export interface FlyPose {
  x: number;
  y: number;
  z: number;
  /** 水平偏航角（弧度），forward = (-sin(yaw)*cos(pitch), sin(pitch), -cos(yaw)*cos(pitch)) */
  yaw: number;
  /** 俯仰角（弧度，限制在 [-1.25, 1.25]） */
  pitch: number;
  fov: number;
}

export interface FlyInputState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  fast: boolean;
}

export interface SolidBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface FlySolidMap {
  readonly boxes: readonly SolidBox[];
  readonly maxRadius: number;
  readonly centerX: number;
  readonly centerZ: number;
  isBlocked(x: number, y: number, z: number, radius?: number): boolean;
}

const DEG = Math.PI / 180;

export function computeFlyFov(aspect: number): number {
  const safeAspect = Math.max(0.35, aspect);
  const half = Math.atan(Math.tan((FLY_ACROSS_MIN_DEG * 0.5) * DEG) / safeAspect) / DEG;
  return Math.min(FLY_FOV_MAX, Math.max(FLY_FOV_MIN, half * 2));
}

export function getFlyBasis(pose: FlyPose): {
  forward: [number, number, number];
  right: [number, number, number];
  flatForward: [number, number, number];
} {
  const sy = Math.sin(pose.yaw);
  const cy = Math.cos(pose.yaw);
  const sp = Math.sin(pose.pitch);
  const cp = Math.cos(pose.pitch);
  return {
    forward: [-sy * cp, sp, -cy * cp],
    right: [cy, 0, -sy],
    flatForward: [-sy, 0, -cy],
  };
}

/**
 * 从当前体素与不规则网格生成轻量碰撞体集合（每根占格柱体一个包围盒，含屋顶净高余量）。
 */
export function buildFlySolidMap(
  grid: IrregularQuadGrid,
  voxels: VoxelGrid,
  centerX = 0,
  centerZ = 0,
  islandRadius = 12,
): FlySolidMap {
  const colMaxY = new Map<number, number>();
  for (const v of voxels.values()) {
    const prev = colMaxY.get(v.quadId) ?? -1;
    if (v.y > prev) colMaxY.set(v.quadId, v.y);
  }

  const boxes: SolidBox[] = [];
  for (const [quadId, topY] of colMaxY.entries()) {
    const q = grid.quads[quadId];
    if (!q) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of q.verts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const maxY =
      topY === 0
        ? PLINTH_HEIGHT + 0.08
        : PLINTH_HEIGHT + topY * LAYER_HEIGHT + 0.62;
    boxes.push({ minX, maxX, minY: 0, maxY, minZ, maxZ });
  }

  const maxRadius = Math.max(26, islandRadius + 20);

  return {
    boxes,
    maxRadius,
    centerX,
    centerZ,
    isBlocked(x: number, y: number, z: number, radius = FLY_COLLISION_RADIUS): boolean {
      if (y < FLY_WATER_FLOOR_Y) return true;
      for (let i = 0; i < boxes.length; i++) {
        const b = boxes[i]!;
        if (
          x + radius > b.minX &&
          x - radius < b.maxX &&
          z + radius > b.minZ &&
          z - radius < b.maxZ &&
          y + radius * 0.55 > b.minY &&
          y - radius * 0.65 < b.maxY
        ) {
          return true;
        }
      }
      return false;
    },
  };
}

/**
 * 为入画漫游挑选一个视野开阔、面向岛心且无碰撞遮挡的街巷/临水起始机位。
 */
export function computeFlyEntryPose(
  cameraPos: { x: number; y: number; z: number },
  targetPos: { x: number; y: number; z: number },
  solids: FlySolidMap,
  aspect: number,
): FlyPose {
  const dx = cameraPos.x - targetPos.x;
  const dz = cameraPos.z - targetPos.z;
  const horiz = Math.hypot(dx, dz) || 1;
  const dirX = dx / horiz;
  const dirZ = dz / horiz;

  // 停在建筑外缘略贴水面的临河游船视点，再向岛心仰望飞檐
  let dist = Math.min(Math.max(4.5, horiz * 0.44), 10.5);
  let x = targetPos.x + dirX * dist;
  let z = targetPos.z + dirZ * dist;
  let y = 1.85;

  for (let attempt = 0; attempt < 12; attempt++) {
    if (!solids.isBlocked(x, y, z)) break;
    dist += 1.05;
    y = Math.min(4.2, y + 0.25);
    x = targetPos.x + dirX * dist;
    z = targetPos.z + dirZ * dist;
  }

  const lookDx = targetPos.x - x;
  const lookDy = targetPos.y + 0.65 - y;
  const lookDz = targetPos.z - z;
  const lookHoriz = Math.hypot(lookDx, lookDz) || 1;
  const yaw = Math.atan2(-lookDx, -lookDz);
  const pitch = Math.max(-0.55, Math.min(0.45, Math.atan2(lookDy, lookHoriz)));

  return {
    x,
    y,
    z,
    yaw,
    pitch,
    fov: computeFlyFov(aspect),
  };
}

/**
 * 带轴分离滑动碰撞的单步飞行更新（纯函数，零分配，帧率无关）。
 */
export function stepFlyPose(
  pose: FlyPose,
  input: FlyInputState,
  dt: number,
  solids: FlySolidMap,
): FlyPose {
  const safeDt = Math.min(0.08, Math.max(0, dt));
  if (safeDt <= 0) return pose;

  const { flatForward, right } = getFlyBasis(pose);
  let moveX = 0;
  let moveY = 0;
  let moveZ = 0;

  if (input.forward) {
    moveX += flatForward[0];
    moveZ += flatForward[2];
  }
  if (input.backward) {
    moveX -= flatForward[0];
    moveZ -= flatForward[2];
  }
  if (input.right) {
    moveX += right[0];
    moveZ += right[2];
  }
  if (input.left) {
    moveX -= right[0];
    moveZ -= right[2];
  }
  if (input.up) moveY += 1;
  if (input.down) moveY -= 1;

  const horizLen = Math.hypot(moveX, moveZ);
  if (horizLen > 1e-4) {
    moveX /= horizLen;
    moveZ /= horizLen;
  }

  const speed = FLY_MOVE_SPEED * (input.fast ? FLY_FAST_MULTIPLIER : 1);
  let nextX = pose.x;
  let nextY = pose.y;
  let nextZ = pose.z;

  const tryX = nextX + moveX * speed * safeDt;
  if (!solids.isBlocked(tryX, nextY, nextZ)) {
    nextX = tryX;
  }

  const tryZ = nextZ + moveZ * speed * safeDt;
  if (!solids.isBlocked(nextX, nextY, tryZ)) {
    nextZ = tryZ;
  }

  const tryY = Math.min(FLY_CEILING_Y, Math.max(FLY_WATER_FLOOR_Y, nextY + moveY * speed * 0.78 * safeDt));
  if (!solids.isBlocked(nextX, tryY, nextZ)) {
    nextY = tryY;
  }

  // 限制在岛域合理航程内，防止飞丢看不到岛屿
  const offX = nextX - solids.centerX;
  const offZ = nextZ - solids.centerZ;
  const dist = Math.hypot(offX, offZ);
  if (dist > solids.maxRadius) {
    const scale = solids.maxRadius / dist;
    nextX = solids.centerX + offX * scale;
    nextZ = solids.centerZ + offZ * scale;
  }

  return {
    ...pose,
    x: nextX,
    y: nextY,
    z: nextZ,
  };
}

export function applyFlyLookDelta(pose: FlyPose, deltaX: number, deltaY: number, sensitivity = 0.0042): FlyPose {
  const nextYaw = pose.yaw - deltaX * sensitivity;
  const nextPitch = Math.max(-1.22, Math.min(1.22, pose.pitch - deltaY * sensitivity));
  return {
    ...pose,
    yaw: nextYaw,
    pitch: nextPitch,
  };
}
