# B7 任务卡验收报告：相机手感、限位与 0.5 秒平滑复位

- **任务卡**：`B7`（`docs/05` 第 6.3 节、`docs/06` 第 8 节）
- **日期**：2026-12-07
- **结论**：通过（限位与复位单元测试 3/3 + 全量单测 43/43 + 浏览器端中键平移/滚轮缩放/F 键与双击空白水面复位实测全部通过）

## 1. 改动清单

1. **相机限位与复位核心模块**（`src/render/cameraController.ts`）
   - `CAMERA_LIMITS` 严格对齐 `docs/05` 第 6.3 节：
     - 俯仰角 `18°–72°`（`minPolarRad = 18°`、`maxPolarRad = 72°`，绝不钻水下也不完全俯视）；
     - 缩放距离 `6–40`；
     - 平移边界为岛包围盒外扩 `4` 单位；
     - 阻尼系数 `dampingFactor = 0.14`（60fps 下松手 0.4s 内干脆停稳）；
     - 复位平滑时长 `0.5s`。
   - `computeIslandBounds`、`clampPanTarget`（越界时同步修正 `camera.position` 与 `target`，防止撞边扭转视角）、`clampCameraSpherical`、`computeResetCameraPose`、`CameraResetAnimator`（三次 smoothstep 缓动，用户拖拽/滚轮时即时打断）。
2. **引擎相机控制与交互接线**（`src/render/engine.ts`、`src/App.tsx`、`src/components/HudOverlay.tsx`）
   - 开启 `OrbitControls` 中键平移（`MIDDLE: PAN`、`screenSpacePanning = false`）、双指捏合+双指平移（`TWO: DOLLY_PAN`）、指针位置缩放（`zoomToCursor = true`）、右键保持 `null` 专供拆除。
   - 新增 `engine.resetCameraView(0.5)`：按 `F` 键或双击空白水面（未命中已有建筑/台基代理体）平滑回到整岛构图；用户开始拖拽或滚轮时自动打断复位动画。
   - 每次岛屿重建同步更新 `islandBounds`，每帧 `build` 模式下对平移目标执行 `clampPanTarget`。
   - 更新底部提示语补充中键平移与 `F`/双击水面复位说明。
3. **自动化限位与复位测试**（`src/render/cameraController.test.ts`）
   - 覆盖平移外扩 4 单位限位与相对视角保持、缩放 `[6, 40]` 与俯仰 `[18°, 72°]` 极值钳制、演示岛/空岛复位机位合法性及 0.5s 平滑收敛与打断。

## 2. 自动化门禁与实测指标

| 检查项 | 结果 | 实测数据 |
| --- | --- | --- |
| `npm run lint`（`tsc --noEmit`） | PASS | 0 错误 |
| `npm test`（`gridLogic.test.ts`） | PASS | 10 / 10 |
| `cameraController.test.ts` + 全部骨架/不变量测试 | PASS | 43 / 43（B7 3/3 + 17/17 不变量全绿） |
| `npm run build` | PASS | 363 ms，0 报错 |
| Playwright 实机操作（缩放/中键平移/F 键/双击水面） | PASS | 0 pageerror，3 张实机截图均正常 |

## 3. 核图记录

- `shots/B7_pan_clamped.png`：滚轮放大至近距 + 中键大幅拖动后，镜头稳稳被限制在距离 ≥ 6 且岛包围盒外扩 4 单位内，无穿水底、无跑丢。
- `shots/B7_reset_after_F.png`：按 `F` 键 0.5s 平滑回到完整囊括整座岛的 3/4 俯斜构图。
- `shots/B7_reset_after_dblclick.png`：拉远旋转至背面后双击空白水面，平滑复位动画正常触发并向正面整岛机位收拢。
