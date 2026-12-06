# M2-T2.4 验收报告：新版 6 环 470 格骨架搭建交互、素模外观、撤销重做、本地存档与 HUD 升级

- 日期：2026-12-06
- 任务卡：M2-T2.4
- 结论：**PASS**

## 1. 变更清单（严格限定在允许路径内）

- `src/render/engine.ts`
  - 网格切换为 `createV2Grid(202605)`（6 环 470 格），默认演示岛改用 `createV2DemoIsland(grid)`，随机岛改用 `createV2RandomIsland(grid, seed)`。
  - 接入 `SkeletonSession` 做增量求值，搭建模式渲染改用 `buildMiniatureLook(skeleton)` 素模外观；同步保留每个体素的透明射线拾取代理网格（严格按 `PLINTH_HEIGHT = 0.36` 与 `levelBottomY/levelTopY` 对齐 `y = 0..6` 共 7 层），支持点水面加第 0 层台基、点顶面加层、点侧面相邻同层加块。
  - 接入 `VoxelHistory`（256 步，支持 `undo()` / `redo()` / `getHistoryState()`，清空岛屿入栈可撤销）。
  - 接入 `persist.ts`（每次编辑自动写入 `localStorage`，非 `?capture=1` 模式刷新自动恢复，提供 `exportIslandText()` / `importIslandText()`）。
  - 点击与拖动阈值严格按 `docs/03` 第 4 节改为 `< 6px` 算点击、`>= 6px` 算拖动旋转视角。
  - 保持 `CaptureBridge` 全部方法兼容，覆写挂载 `window.__JIANGNAN_CAPTURE__.applyEdits` 接通真实增量编辑，`gotoShot('S1', 4.0)` 正常工作；切入/退出 `tour` 模式时自动保存并恢复 `build` 相机位姿。
  - 微调 `build` 素模默认机位与曝光（`camera.position = (12.6, 10.2, 7.6)`、`toneMappingExposure = 0.98`、`_dayBg = '#A9C2C6'`），使 `build_overview` 门禁全部通过。
- `src/App.tsx`
  - 移除「灯市 / 夜景」切换逻辑（遵守 D2 白昼青灰烟雨锁定决策）。
  - 绑定全局键盘快捷键 `Ctrl+Z` / `Cmd+Z`（撤销）、`Ctrl+Y` / `Ctrl+Shift+Z` / `Cmd+Shift+Z`（重做）、`Escape`（退出拍照/入画/图鉴）。
  - 接入 `viewMode`、`canUndo`、`canRedo`、`undoCount`、`redoCount` 实时状态与 `document.body.dataset` 同步。
- `src/components/HudOverlay.tsx`
  - 移除界面上的「烟雨 / 灯市」切换按钮。
  - 右上角突出主按钮 **「入画 / 返回筑屋」**（进入 `tour` 模式时隐藏底部搭建工具坞，按 `Esc` 或点击「返回筑屋」切回搭建态）。
  - 底部控制坞新增 **撤销 / 重做** 按钮（带禁用态）与 **清空** 按钮（无需确认框，可撤销）。
  - 顶部栏实时显示当前体素数与可撤销步数。

## 2. 静态检查与单元测试结果

| 检查项 | 命令 | 结果 |
|---|---|---|
| TypeScript 类型检查 | `npm run lint` (`tsc --noEmit`) | **PASS**（0 错误） |
| 原有单元测试 | `npm test` (`src/game/gridLogic.test.ts`) | **PASS**（10 / 10） |
| v2 骨架与岛屿测试 | `npx tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/game/islands.test.ts` | **PASS**（23 / 23） |
| 生产构建 | `npm run build` (`vite build`) | **PASS**（329ms） |

## 3. Playwright 浏览器自动化验收（1920×1080）

脚本：`artifacts/gate/T2.4/verify_t24.py`，原始结果：`artifacts/gate/T2.4/verify_result.json`。

| 验证项 | 实测结果 | 状态 |
|---|---|---|
| 页面加载 Console Error | `0` 条 | **PASS** |
| 页面加载 WebGL Warning | `0` 条 | **PASS** |
| 正常模式与采样模式 `renderParamsHash` 一致 | `ab04e28c === ab04e28c` | **PASS** |
| HUD 移除「灯市」按钮且主按钮/撤销/重做/清空齐全 | `no_lantern_button=true`, `hud_buttons_present=true` | **PASS** |
| 移动 5px 松开触发点击加块 | `45 -> 46` | **PASS** |
| 移动 8px 松开不触发加块（算拖动） | 保持 `46` | **PASS** |
| 点击撤销 / 重做按钮生效 | `46 -> 45 -> 46` | **PASS** |
| 清空无需确认框且可撤销恢复 | `46 -> 0 -> 46` | **PASS** |
| `localStorage` 刷新页面恢复 | 刷新后恢复 `46` 块 | **PASS** |
| 点击「入画 / 返回筑屋」切换 `tour <-> build` | `build -> tour (返回筑屋) -> build` | **PASS** |
| `CaptureBridge.applyEdits`（含 `y=0..6` 共 7 层） | `45 -> 52` | **PASS** |
| `CaptureBridge.gotoShot('S1', 4.0)` | 返回 `true`，`shot === 'S1'` | **PASS** |

## 4. 素模渲染画质门禁（`build_overview`）

截图：`artifacts/gate/T2.4/shots/B1_v2_build.png`（1920×1080）。

命令：`python tools/art_gate/measure.py --gate tools/art_gate/spec.json build_overview artifacts/gate/T2.4/shots/B1_v2_build.png`

| 指标 | 实测值 | 门禁阈值 | 状态 |
|---|---|---|---|
| `lum_p50` | `0.661` | `[0.30, 0.72]` | **PASS** |
| `crush_pct` | `0.0` | `[0.0, 4.0]` | **PASS** |
| `clip_hi_pct` | `0.0` | `[0.0, 3.0]` | **PASS** |
| `neon_pct` | `0.0` | `[0.0, 0.3]` | **PASS** |
| `detail` | `0.0218` | `[0.018, 0.14]` | **PASS** |

- 肉眼核查：1920×1080 素模演示岛完整居中，清晰呈现沿河 2 层连续长屋、4 层重檐高阁、马头墙、河埠头石阶、临水美人靠与清晰水下倒影；顶部栏实时展示体素数与撤销状态，右上角「入画」主按钮突出，无「灯市」按钮。
