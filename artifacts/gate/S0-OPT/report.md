# S0-OPT 前置合批优化验收报告

> 日期：2026-12-09
> 任务卡：S0-OPT 前置渲染合批优化（解除 S0 Draw Calls 停止条件）
> 结论：**PASS — 全 9 个 1080p 采样机位主场景 Draw Calls 从 `46–130` 降至 `10–11`（全部严守锁定硬门禁 `≤ 12`，留出 1–2 DC 余量），控制台 0 Error，零视觉回退；S0 停止条件已解除，可进入 S1。**

## 1. 改动清单

1. **建筑本体与倒影合批（`src/render/looks/miniature/buildMiniatureSkeleton.ts` + `src/render/looks/miniature/inkLinePass.ts`）**：
   - `GeometryBucket` 新增逐顶点 `aMatInfo`（`vec2(mode, categoryId)`），并将各类材质固定基色烘焙入顶点色 `aColor`，升级 `createMineralPigmentMaterial` 按 `vMode` 分支着色，同时更新 `InkLinePass` G-Buffer 着色器读取 `aMatInfo.y`，完整保留跨类别界画描边。
   - `buildMiniatureLook(..., { batched: true })`（实时渲染路径）将建筑本体由 10–11 个 Mesh 合并为 **3 个 Mesh**（`miniature-opaque-front`、`miniature-opaque-double`、`miniature-shore`），并提供 **1 个单批次合并倒影网格** `reflectionMesh`（`miniature-reflection`），使建筑+倒影由 **20–22 DC 降至 4 DC**。
   - 默认未传 `batched` 时仍保留语义分批（`miniature-plinth/wall/roof/wood/shore`），100% 兼容既有几何不变量测试契约。
2. **飞鸟群合批（`src/render/looks/miniature/quadBuilders.ts`）**：
   - 新增 `createInstancedSparrowFlock(count)`：将单只麻雀 19 个零件合并为单一 `BufferGeometry`（含 `aColor`、`aWingSide`），在顶点着色器按每实例 `aFlap` 旋转双翼并附带 Three.js `<tonemapping_fragment>` / `<colorspace_fragment>` 输出，4 只飞鸟由最高 **76 DC 降至 1 DC**。
3. **低空薄雾合批（`src/render/env/weatherFx.ts`）**：
   - 重写 `createMistBanks`：以单张 `THREE.InstancedMesh`（18 实例相机朝向公告板 + 逐实例 `aCenter`/`aParams`）替代 18 个独立 `Sprite`，由 **18 DC 降至 1 DC**，并补充无 DOM 环境下的安全贴图回退以支持 Node 单测。
4. **炊烟合批与雨滴涟漪入水着色器（`src/render/engine.ts` + `src/render/looks/miniature/silkWater.ts`）**：
   - 烟囱炊烟改为单一 `THREE.InstancedMesh`（容量 64，逐实例 `aOpacity`），由最高 **18+ DC 降至 0–1 DC**。
   - 移除 22 个独立 `RingGeometry` 涟漪网格，将 `silkWater.ts` 水面波纹槽由 8 扩充至 12，所有建造/拆除/雨滴涟漪直接复用丝绢水面着色器（**0 额外 DC**）。
5. **单测补充（`src/render/looks/miniature/batching.test.ts`）**：
   - 新增 3 项自动化单测，校验合批后网格数、三角面守恒、单批次倒影、全帧 DC 预算 `≤ 12`、实例化飞鸟与实例化薄雾。
6. **未改锁定项**：未改动 `tools/art_gate/spec.json`、未修改锁定门禁阈值（`≤ 12`），未触碰 `docs/refs/concept/` 参考图。

## 2. S0 vs S0-OPT 1080p 实测对比表（3 岛 × 3 机位）

测试环境与 S0 完全一致：`1920×1080`，`HeadlessChrome/155.0.8059.12`，`ANGLE / SwiftShader`（软渲染回退，`composerActive = false`），控制台 Error = `0`，`renderParamsHash = 5e8e9527` 不变。

| 场景 | 机位 | S0 DC | **S0-OPT DC** | 降幅 | 门禁(≤12) | 三角面数 | S0 Avg Wall | **S0-OPT Avg Wall** | **S0-OPT P95 Wall** | 截图 |
|---|---|---:|---:|---:|---|---:|---:|---:|---:|---|
| `demo`（47 块） | `default` | 46 | **11** | -76.1% | **PASS** | 27,052 | 4.48 ms | **0.93 ms** | 1.60 ms | `shots/demo_default.png` |
| `demo`（47 块） | `low` | 46 | **11** | -76.1% | **PASS** | 27,052 | 5.63 ms | **1.35 ms** | 2.10 ms | `shots/demo_low.png` |
| `demo`（47 块） | `far` | 122 | **11** | **-91.0%** | **PASS** | 27,052 | 9.91 ms | **0.86 ms** | 1.50 ms | `shots/demo_far.png` |
| `random_20261206`（110 块） | `default` | 47 | **11** | -76.6% | **PASS** | 56,580 | 2.40 ms | **1.02 ms** | 2.60 ms | `shots/random_20261206_default.png` |
| `random_20261206`（110 块） | `low` | 47 | **11** | -76.6% | **PASS** | 56,580 | 1.98 ms | **0.73 ms** | 1.80 ms | `shots/random_20261206_low.png` |
| `random_20261206`（110 块） | `far` | 130 | **11** | **-91.5%** | **PASS** | 56,580 | 1.97 ms | **0.62 ms** | 1.10 ms | `shots/random_20261206_far.png` |
| `random_20261209`（52 块） | `default` | 82 | **10** | -87.8% | **PASS** | 33,266 | 2.24 ms | **0.49 ms** | 1.10 ms | `shots/random_20261209_default.png` |
| `random_20261209`（52 块） | `low` | 51 | **10** | -80.4% | **PASS** | 33,266 | 1.86 ms | **0.49 ms** | 1.20 ms | `shots/random_20261209_low.png` |
| `random_20261209`（52 块） | `far` | 103 | **10** | **-90.3%** | **PASS** | 33,266 | 2.20 ms | **0.46 ms** | 0.80 ms | `shots/random_20261209_far.png` |

> 优化后主场景整帧固定构成：`songSky`(1) + `silkWater`(1) + `miniature-reflection`(1) + `miniature-opaque-front/double/shore`(3) + `rain.lines/splashes`(2) + `mist-banks-instanced`(1) + `sparrow-flock-instanced`(1) + `chimney-smoke-instanced`(0–1) = **10–11 Draw Calls**。

## 3. 跑过的命令与结果

| 命令 | 结果 |
|---|---|
| `npm run lint`（`tsc --noEmit`） | 通过（0 errors） |
| `npm run build` | 通过 |
| `npm test` | 通过（12/12） |
| `npx tsx --test src/render/looks/miniature/batching.test.ts src/skeleton/rules.test.ts src/render/looks/miniature/geometryInvariants.test.ts src/skeleton/props.test.ts` | 通过（32/32） |
| `npx tsx --test src/skeleton/incremental.test.ts` | 通过（4/4，`P50=2.49ms, P95=4.65ms`） |
| 1080p Playwright 全 9 机位采样 + `playwright-cli console error` | 9/9 通过（`10–11 DC ≤ 12`），控制台 Error = 0 |

## 4. 逐图核验与修复记录

- 对比 `artifacts/gate/S0-OPT/shots/` 与 `artifacts/gate/S0/shots/`（`demo_default`、`demo_low`、`demo_far`、`random_20261206_far`、`random_20261209_far`）：
  - 粉墙砖缝、青绿琉璃瓦、青瓦攒尖、红栏、石台基水线晕染、乌篷船、水面倒影、低空薄雾、雨丝与鱼鳞水纹涟漪、烟囱炊烟全部与 S0 视觉一致，无闪烁/缺面/穿模。
  - 首轮核图发现 `demo_far` 中实例化飞鸟羽色较 S0 偏深（自定义 `ShaderMaterial` 未走 Three.js 色调映射与 sRGB 转换），已补齐 `#include <tonemapping_fragment>` 与 `#include <colorspace_fragment>` 并复采 3 张 `far` 截图确认还原 S0 暖棕羽色。
