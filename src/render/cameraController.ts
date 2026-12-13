import * as THREE from 'three';
import type { VoxelGrid } from '../game/gridLogic';
import type { IrregularQuadGrid } from '../game/types';
import { levelTopY } from '../skeleton/constants';

/** B7 相机硬参数 */
export const CAMERA_LIMITS = {
  /** OrbitControls 极角：18° 到 88°，可贴近海平面平视但不会钻入水下 */
  minPolarDeg: 18,
  maxPolarDeg: 88,
  minPolarRad: THREE.MathUtils.degToRad(18),
  maxPolarRad: THREE.MathUtils.degToRad(88),
  /** 缩放距离范围：1.6 到 120，适配宽广搭建画布 */
  minDistance: 1.6,
  maxDistance: 120,
  /** 平移范围：岛包围盒外扩 4 个单位以内 */
  panBoundsPadding: 4,
  /** 松手后 0.4 秒内停稳（60fps 下 (1 - 0.14)^24 ≈ 0.026） */
  dampingFactor: 0.14,
  /** 复位平滑过渡时长（秒） */
  resetDurationSec: 0.5,
} as const;

export interface IslandBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  maxY: number;
  centerX: number;
  centerZ: number;
  radiusXZ: number;
}

export interface CameraPose {
  position: THREE.Vector3;
  target: THREE.Vector3;
}

/**
 * 计算当前岛屿体素的世界空间 XZ 包围盒与最高高度。
 * 空岛时返回以原点为中心、半径 4 的默认水域范围。
 */
export function computeIslandBounds(
  grid: VoxelGrid,
  quadGrid: IrregularQuadGrid,
): IslandBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let maxY = 1.6;
  let count = 0;

  for (const v of grid.values()) {
    const q = quadGrid.quads[v.quadId];
    if (!q) continue;
    for (let i = 0; i < 4; i++) {
      const p = q.verts[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const top = v.y === 0 ? 0.5 : levelTopY(v.y) + 0.6;
    if (top > maxY) maxY = top;
    count++;
  }

  if (count === 0) {
    return {
      minX: -4,
      maxX: 4,
      minZ: -4,
      maxZ: 4,
      maxY: 1.6,
      centerX: 0,
      centerZ: 0,
      radiusXZ: 4,
    };
  }

  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;
  const radiusXZ = Math.max(2.2, Math.hypot(maxX - minX, maxZ - minZ) * 0.5);

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    maxY,
    centerX,
    centerZ,
    radiusXZ,
  };
}

/**
 * 将 OrbitControls 的平移目标钳制在「岛包围盒外扩 pad（默认 4 单位）」以内，
 * 并同步修正相机位置，避免到达边界后镜头角度发生漂移。
 * 返回是否发生了钳制。
 */
export function clampPanTarget(
  target: THREE.Vector3,
  cameraPosition: THREE.Vector3,
  bounds: IslandBounds,
  pad: number = CAMERA_LIMITS.panBoundsPadding,
): boolean {
  const minX = bounds.minX - pad;
  const maxX = bounds.maxX + pad;
  const minZ = bounds.minZ - pad;
  const maxZ = bounds.maxZ + pad;

  const clampedX = THREE.MathUtils.clamp(target.x, minX, maxX);
  const clampedY = THREE.MathUtils.clamp(target.y, 0.2, Math.max(2.0, bounds.maxY + 1.2));
  const clampedZ = THREE.MathUtils.clamp(target.z, minZ, maxZ);

  const dx = clampedX - target.x;
  const dy = clampedY - target.y;
  const dz = clampedZ - target.z;

  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6 && Math.abs(dz) < 1e-6) {
    return false;
  }

  target.set(clampedX, clampedY, clampedZ);
  cameraPosition.x += dx;
  cameraPosition.y += dy;
  cameraPosition.z += dz;
  return true;
}

export function clampPanTargetHeight(
  target: THREE.Vector3,
  cameraPosition: THREE.Vector3,
  bounds: IslandBounds,
): boolean {
  const clampedY = THREE.MathUtils.clamp(target.y, 0.2, Math.max(2.0, bounds.maxY + 1.2));
  const dy = clampedY - target.y;
  if (Math.abs(dy) < 1e-6) return false;
  target.y = clampedY;
  cameraPosition.y += dy;
  return true;
}

/**
 * 强校验并钳制相机相对 target 的球坐标（距离 [1.6, 120]、俯仰极角 [18°, 88°]）。
 */
export function clampCameraSpherical(
  cameraPosition: THREE.Vector3,
  target: THREE.Vector3,
): void {
  const offset = cameraPosition.clone().sub(target);
  const spherical = new THREE.Spherical().setFromVector3(offset);
  spherical.radius = THREE.MathUtils.clamp(
    spherical.radius,
    CAMERA_LIMITS.minDistance,
    CAMERA_LIMITS.maxDistance,
  );
  spherical.phi = THREE.MathUtils.clamp(
    spherical.phi,
    CAMERA_LIMITS.minPolarRad,
    CAMERA_LIMITS.maxPolarRad,
  );
  offset.setFromSpherical(spherical);
  cameraPosition.copy(target).add(offset);
}

/**
 * 计算复位机位：完整框住当前岛屿的俯斜经典画卷构图（距离严格落在 [6, 40]，仰角 ~38°）。
 */
export function computeResetCameraPose(
  bounds: IslandBounds,
  fovDeg: number,
  aspect: number,
): CameraPose {
  const target = new THREE.Vector3(
    bounds.centerX,
    Math.min(2.2, Math.max(0.85, bounds.maxY * 0.32)),
    bounds.centerZ,
  );

  const vFov = THREE.MathUtils.degToRad(Math.max(15, fovDeg));
  const hFov = 2 * Math.atan(Math.tan(vFov * 0.5) * Math.max(0.5, aspect));
  // 38° 俯角下岛的纵向投影约为水平半径的 0.62 倍，纵横分别取景，避免竖屏下过度拉远
  const fitH = bounds.radiusXZ * 1.06 + bounds.maxY * 0.15;
  const fitV = bounds.radiusXZ * 0.72 + bounds.maxY * 0.45;
  const distV = fitV / Math.sin(vFov * 0.5);
  const distH = fitH / Math.sin(hFov * 0.5);
  const dist = THREE.MathUtils.clamp(
    Math.max(distV, distH, 12),
    CAMERA_LIMITS.minDistance,
    CAMERA_LIMITS.maxDistance,
  );

  // 经典宋画 3/4 俯斜角（仰角约 38°，水平方位与默认机位一致）
  const elev = THREE.MathUtils.degToRad(38);
  const azim = Math.atan2(13.6, 7.6);
  const horiz = dist * Math.cos(elev);
  const position = new THREE.Vector3(
    target.x + horiz * Math.sin(azim),
    target.y + dist * Math.sin(elev),
    target.z + horiz * Math.cos(azim),
  );

  return { position, target };
}

/**
 * 0.5 秒平滑复位过渡器（三次 smoothstep 缓动，用户拖拽/滚轮时可即时 cancel）。
 */
export class CameraResetAnimator {
  private active = false;
  private elapsed = 0;
  private duration: number = CAMERA_LIMITS.resetDurationSec;
  private fromPos = new THREE.Vector3();
  private toPos = new THREE.Vector3();
  private fromTarget = new THREE.Vector3();
  private toTarget = new THREE.Vector3();

  public get isActive(): boolean {
    return this.active;
  }

  public start(
    currentPos: THREE.Vector3,
    currentTarget: THREE.Vector3,
    goal: CameraPose,
    durationSec: number = CAMERA_LIMITS.resetDurationSec,
  ): void {
    this.fromPos.copy(currentPos);
    this.fromTarget.copy(currentTarget);
    this.toPos.copy(goal.position);
    this.toTarget.copy(goal.target);
    this.elapsed = 0;
    this.duration = Math.max(0.01, durationSec);
    this.active = true;
  }

  public cancel(): void {
    this.active = false;
  }

  public step(
    dt: number,
    cameraPos: THREE.Vector3,
    target: THREE.Vector3,
  ): boolean {
    if (!this.active) return false;
    this.elapsed += Math.max(0, dt);
    const raw = Math.min(1, this.elapsed / this.duration);
    // Cubic ease-out / smoothstep 兼具柔和起步与干脆停稳
    const t = raw * raw * (3 - 2 * raw);
    cameraPos.lerpVectors(this.fromPos, this.toPos, t);
    target.lerpVectors(this.fromTarget, this.toTarget, t);
    if (raw >= 1) {
      this.active = false;
    }
    return true;
  }
}
