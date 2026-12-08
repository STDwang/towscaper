import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { createV2DemoIsland, createV2Grid, V2_DEFAULT_SEED } from '../game/islands';
import {
  CAMERA_LIMITS,
  CameraResetAnimator,
  clampPanTargetHeight,
  clampCameraSpherical,
  clampPanTarget,
  computeIslandBounds,
  computeResetCameraPose,
} from './cameraController';

test('[B7] 平移范围严格限制在岛包围盒外扩 4 个单位以内且保持相机相对角度不变', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const bounds = computeIslandBounds(demo, grid);

  const target = new THREE.Vector3(bounds.maxX + 25, 1.0, bounds.minZ - 30);
  const cam = target.clone().add(new THREE.Vector3(10, 8, 6));
  const relBefore = cam.clone().sub(target);

  const clamped = clampPanTarget(target, cam, bounds, CAMERA_LIMITS.panBoundsPadding);
  assert.equal(clamped, true);
  assert.ok(target.x <= bounds.maxX + 4 + 1e-6);
  assert.ok(target.x >= bounds.minX - 4 - 1e-6);
  assert.ok(target.z <= bounds.maxZ + 4 + 1e-6);
  assert.ok(target.z >= bounds.minZ - 4 - 1e-6);

  // 相机相对 target 的向量应保持一致，不因撞边界而扭转角度
  const relAfter = cam.clone().sub(target);
  assert.ok(relAfter.distanceTo(relBefore) < 1e-5);
});

test('[B7] 缩放距离限制在配置范围内、俯仰极角限制在 [18°, 88°]', () => {
  const target = new THREE.Vector3(0, 1, 0);

  // 1) 过近且钻到水下（polar > 90°）
  const camTooClose = new THREE.Vector3(2, -1, 0);
  clampCameraSpherical(camTooClose, target);
  const sp1 = new THREE.Spherical().setFromVector3(camTooClose.clone().sub(target));
  assert.ok(sp1.radius >= CAMERA_LIMITS.minDistance - 1e-5 && sp1.radius <= CAMERA_LIMITS.maxDistance + 1e-5);
  assert.ok(sp1.phi >= CAMERA_LIMITS.minPolarRad - 1e-5 && sp1.phi <= CAMERA_LIMITS.maxPolarRad + 1e-5);
  assert.ok(Math.abs(sp1.phi - CAMERA_LIMITS.maxPolarRad) < 1e-5);

  // 2) 过远且完全俯视（polar ≈ 0°, dist = 90）
  const camTooFar = new THREE.Vector3(0.01, 91, 0.01);
  clampCameraSpherical(camTooFar, target);
  const sp2 = new THREE.Spherical().setFromVector3(camTooFar.clone().sub(target));
  assert.ok(sp2.radius >= CAMERA_LIMITS.minDistance - 1e-5 && sp2.radius <= CAMERA_LIMITS.maxDistance + 1e-5);
  assert.ok(sp2.phi >= CAMERA_LIMITS.minPolarRad - 1e-5 && sp2.phi <= CAMERA_LIMITS.maxPolarRad + 1e-5);
});

test('[B7] 屏幕空间平移可将视线高度落到海平面附近，且保留相机相对位置', () => {
  const bounds = computeIslandBounds(new Map(), createV2Grid(V2_DEFAULT_SEED));
  const target = new THREE.Vector3(0, -2, 0);
  const camera = new THREE.Vector3(4, 8, 6);
  const relative = camera.clone().sub(target);

  assert.equal(clampPanTargetHeight(target, camera, bounds), true);
  assert.equal(target.y, 0.2);
  assert.ok(camera.clone().sub(target).distanceTo(relative) < 1e-6);
  assert.equal(clampPanTargetHeight(target, camera, bounds), false);
});

test('[B7] 复位机位能框住演示岛与空岛，且 0.5 秒平滑过渡准确收敛并可打断', () => {
  const grid = createV2Grid(V2_DEFAULT_SEED);
  const demo = createV2DemoIsland(grid);
  const demoBounds = computeIslandBounds(demo, grid);
  const emptyBounds = computeIslandBounds(new Map(), grid);

  for (const b of [demoBounds, emptyBounds]) {
    const pose = computeResetCameraPose(b, 30, 16 / 9);
    const dist = pose.position.distanceTo(pose.target);
    assert.ok(dist >= CAMERA_LIMITS.minDistance && dist <= CAMERA_LIMITS.maxDistance);
    const sp = new THREE.Spherical().setFromVector3(pose.position.clone().sub(pose.target));
    assert.ok(sp.phi >= CAMERA_LIMITS.minPolarRad && sp.phi <= CAMERA_LIMITS.maxPolarRad);
  }

  // 0.5 秒平滑复位插值验证
  const goal = computeResetCameraPose(demoBounds, 30, 16 / 9);
  const curPos = new THREE.Vector3(25, 4, -20);
  const curTgt = new THREE.Vector3(4, 1, -4);
  const anim = new CameraResetAnimator();
  anim.start(curPos, curTgt, goal, CAMERA_LIMITS.resetDurationSec);
  assert.equal(anim.isActive, true);

  // 0.25s 时应位于中点（smoothstep(0.5) = 0.5）
  anim.step(0.25, curPos, curTgt);
  assert.equal(anim.isActive, true);
  assert.ok(curPos.distanceTo(goal.position) > 1.0);

  // 再过 0.25s 应精确收敛并结束动画
  anim.step(0.25, curPos, curTgt);
  assert.equal(anim.isActive, false);
  assert.ok(curPos.distanceTo(goal.position) < 1e-5);
  assert.ok(curTgt.distanceTo(goal.target) < 1e-5);

  // 中途 cancel 立即停止
  anim.start(new THREE.Vector3(10, 10, 10), new THREE.Vector3(), goal, 0.5);
  anim.cancel();
  assert.equal(anim.isActive, false);
});
