# S0 性能与画面基线报告

> 日期：2026-12-09
> 任务卡：S0 性能与画面基线（进入 S1 前提）
> 结论：**触发总控第 8 节停止条件——现状主场景 Draw Calls（46–130）已显著超出锁定硬门禁（≤ 12），已暂停进入 S1，等待用户决策。**

## 1. 改动清单

- 本卡仅采集性能与画面基线，**未改动任何游戏、渲染、骨架或 `spec.json` 代码**。
- 新增产物：
  - `artifacts/gate/S0/telemetry.json`
  - `artifacts/gate/S0/report.md`
  - `artifacts/gate/S0/shots/*.png`（3 岛 × 3 机位，共 9 张 1080p 基线截图）
- 同步更新：`docs/STATE.md`（写入 S0 基线实测数据与停止条件阻塞）。

## 2. 测试环境

- **OS**：Linux 4.19.0-gvisor x86_64（容器沙箱）
- **CPU**：4 vCPU（`lscpu` Model name 在沙箱中不可见）
- **GPU / WebGL**：`ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)`，`WebGL 2.0 (OpenGL ES 3.0 Chromium)`
- **浏览器**：`HeadlessChrome/155.0.8059.12`（`1920×1080`，`devicePixelRatio = 1`）
- **渲染路径说明**：
  - `src/render/engine.ts` 已设置 `renderer.info.autoReset = false`，并在每次 `stepFrame()` 渲染前调用一次 `renderer.info.reset()`，因此 `renderer.info.render.calls` 记录的是整帧累加后的真实 Draw Calls。
  - 由于沙箱为 SwiftShader 软渲染，`detectSoftwareGl()` 为 `true`，`EffectComposer`（`InkLinePass` / `UnrealBloomPass` / `TiltShiftVignettePass` / `OutputPass`）与 ShadowMap 自动关闭；下表实测的 Draw Calls 为**纯主场景单次 `renderer.render(scene, camera)` 的下限值**（开启硬件 GPU 后处理管线后总 Draw Calls 只会更高）。

## 3. 1080p 基线实测表（3 岛 × 3 机位）

每个场景预热后连续采 10 帧（`dt = 1/60`），同时记录引擎内部 `frameMs`（JS 渲染提交耗时）与附带 `gl.finish()` 的单帧端到端耗时 `wallMs`；控制台 Error 数为 `0`。

| 场景 | 种子 | 体素数 | 机位 | Draw Calls | 门禁(≤12) | 三角面数 | Avg JS (ms) | P95 JS (ms) | Avg Wall (ms) | P95 Wall (ms) | 截图 |
|---|---|---:|---|---:|---|---:|---:|---:|---:|---:|---|
| 演示岛 `demo` | `20261206` | 47 | `default` | **46** | FAIL | 26,408 | 3.41 | 7.30 | 4.48 | 8.70 | `shots/demo_default.png` |
| 演示岛 `demo` | `20261206` | 47 | `low` | **46** | FAIL | 26,408 | 4.99 | 30.80 | 5.63 | 31.20 | `shots/demo_low.png` |
| 演示岛 `demo` | `20261206` | 47 | `far` | **122** | FAIL | 27,320 | 7.23 | 39.20 | 9.91 | 39.50 | `shots/demo_far.png` |
| 随机岛 1 `random_20261206` | `20261206` | 110 | `default` | **47** | FAIL | 55,576 | 2.07 | 10.30 | 2.40 | 10.60 | `shots/random_20261206_default.png` |
| 随机岛 1 `random_20261206` | `20261206` | 110 | `low` | **47** | FAIL | 55,576 | 1.40 | 2.20 | 1.98 | 3.80 | `shots/random_20261206_low.png` |
| 随机岛 1 `random_20261206` | `20261206` | 110 | `far` | **130** | FAIL | 56,972 | 1.63 | 2.00 | 1.97 | 2.40 | `shots/random_20261206_far.png` |
| 随机岛 2 `random_20261209` | `20261209` | 52 | `default` | **82** | FAIL | 32,718 | 1.87 | 3.30 | 2.24 | 3.80 | `shots/random_20261209_default.png` |
| 随机岛 2 `random_20261209` | `20261209` | 52 | `low` | **51** | FAIL | 32,698 | 1.47 | 2.20 | 1.86 | 2.50 | `shots/random_20261209_low.png` |
| 随机岛 2 `random_20261209` | `20261209` | 52 | `far` | **103** | FAIL | 33,374 | 1.92 | 4.80 | 2.20 | 5.00 | `shots/random_20261209_far.png` |

> 注：帧时间方面，9 组场景平均帧时间在 `1.86–9.91 ms` 之间；`demo_low` / `demo_far` 在 SwiftShader 软渲染下出现 `31.2 / 39.5 ms` 的 P95 尖峰（软渲染 CPU 调度波动，需在真实硬件 GPU 上复测确认）。但 **Draw Calls（46–130）与 GPU 无关，所有 9 个机位全部超标**。

## 4. Draw Calls 构成拆解（为什么远超 12）

通过静态检查 `buildMiniatureLook` 与 `src/render/engine.ts` / `src/render/env/weatherFx.ts`，确认当前主场景 Draw Calls 来自以下 6 项：

1. **建筑合并批次（`worldGroup` / `miniatureLook`）**：**10–11 Draw Calls**
   - `miniature-plinth`, `miniature-wall_ink`, `miniature-wall_wood`, `miniature-wall_slate`（随机岛）, `miniature-roof`, `miniature-wood`, `miniature-opening`, `miniature-water_accent`, `miniature-gold`, `miniature-shore_white`, `miniature-shore_deep`。
2. **水下平面镜像（`reflectionGroup`）**：**+10–11 Draw Calls**
   - `engine.ts` 将 `miniatureLook.group.clone(true)` 整体倒置渲染一遍。
3. **4 只飞鸟（`sparrowRoot`）**：**+0 ~ +76 Draw Calls（远景暴涨的头号元凶）**
   - `buildSparrow` 每只鸟由约 19 个未合并的独立 `Mesh` 拼装；近景时鸟在视锥外被裁剪，拉远到 `far` 机位（或飞入 `random_20261209_default` 画面）后 4 只全入镜，Draw Calls 直接暴涨 `+76`（`46 → 122`、`47 → 130`）。
4. **低空雾带（`mistBanks`）**：**最高 +18 Draw Calls**
   - `weatherFx.ts` 创建了 18 个独立 `THREE.Sprite` 与独立 `SpriteMaterial`。
5. **烟囱炊烟与雨点涟漪（`smokePuffs` + `ripples`）**：**+2 ~ +20 Draw Calls**
   - 每个烟团（每根烟囱 3 个独立 `Mesh` + `clone()` 材质）和每个活跃雨点圆环各自占 1 个 Draw Call。
6. **基础天水雨网（`songSky` + `silkWater` + `rain.lines` + `rain.splashes` + `waterGridOverlay`）**：**+5 Draw Calls**。

## 5. 跑过的命令与结果

| 命令 | 结果 |
|---|---|
| `npm run lint` | 通过（`tsc --noEmit` 0 errors） |
| `npm test` | 通过（10/10） |
| `npx tsx --test src/skeleton/rules.test.ts src/render/looks/miniature/geometryInvariants.test.ts src/game/gridLogic.test.ts` | 通过（36/36） |
| `npm run build` | 通过（`dist/assets/index-DRxG6FZ8.js` 1,319.37 kB，既有 >500 kB 提示未扩大） |
| 1080p Playwright S0 采样 + `playwright-cli console error` | 9 张基线图生成完毕，控制台 Error = 0 |

## 6. 截图清单与逐张核图记录

全部 9 张 1080p 截图均已人工打开核验：

- `shots/demo_default.png`：演示岛居中，含临水阶梯河埠、廊桥、绿瓦过街楼与四层角楼，倒影清晰，鱼鳞水纹与雨滴涟漪可见；但软渲染无 `InkLinePass` 描边，黛瓦屋面偏死黑，水色偏灰绿，与 `AI_C00_anchor.png` 的绢底青绿界画仍有明显差距。
- `shots/demo_low.png`：22° 低视角，廊桥拱洞、台基石阶与檐下朱栏清晰无穿模；水面雨滴同心圈偏密。
- `shots/demo_far.png`：拉远全景可见上方 4 只盘旋飞鸟（正是触发 Draw Calls 飙升至 122 的来源）与两团飘动薄雾。
- `shots/random_20261206_default.png` / `low.png` / `far.png`：固定种子 `20261206` 生成南北分离的两处建筑群；由于 `setBuildCameraPreset` 固定瞄准原点 `(0, 1.1, 0)`，在 `default` 与 `low` 机位两处聚落分别偏向左下与右上边缘，仅 `far` 机位可同时看清。
- `shots/random_20261209_default.png` / `low.png` / `far.png`：固定种子 `20261209` 生成的两处聚落整体位于南侧偏下区域，导致 `default` 和 `low` 机位大部分画面只有空水面、建筑仅露底部屋顶；`far` 机位可见聚落与上方飞鸟。

## 7. 未解决的问题与停止条件报告

1. **【硬停止条件】Draw Calls 超标（46–130 vs ≤ 12）**：
   - 即便仅算建筑本体 `miniatureLook` 就已占 **10–11 Draw Calls**，加上天、水、倒影、雨、雾、鸟、烟后必然超出 12。
   - **进入 S1 前需要用户拍板**：
     - **方案 A（守住 ≤ 12 硬门禁，先做渲染批合并瘦身）**：先做一张前置优化卡（把建筑进一步合并成按顶点色区分的 ≤ 3 个材质批次、把 `sparrows` / `mistBanks` / `smokePuffs` / `ripples` 全部改为 `InstancedMesh` 或合并粒子批次、评估镜像倒影合批），把整帧主场景压到 ≤ 12 Draw Calls 后再进 S1。
     - **方案 B（由用户批准调整门禁口径或阈值）**：例如区分“建筑主批次 ≤ 12”与“整帧主场景总 Draw Calls ≤ 25/30”，同时仍把飞鸟（76 DC）与雾片（18 DC）合批消除远景尖峰。
2. **`setBuildCameraPreset` 随机岛对焦问题**：当前固定瞄准 `(0, 1.1, 0)`，导致部分随机岛（如 `20261209`）在默认/低机位出框，建议后续改为以 `islandBounds` 中心为目标。
3. **`renderParamsHash` 初始时机差**：正常页面加载时立即读取到的 `window.__JIANGNAN_RENDER_HASH__`（`d5783391`）早于首帧 `updateAtmosphereBlend()` 更新 `fog.density`，导致与采样桥首步后的 `5e8e9527` 不一致。
