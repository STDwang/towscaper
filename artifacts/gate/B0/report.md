# B0 采样与测试准备及基线采集报告

## 结论
通过（B0 出口条件全部满足：32 个图鉴构型 C01–C14 + J01–J18 已落地、16 项几何与接缝不变量测试已建好并产出完整红灯基线清单、45 张 1080p 基线样本与两张图鉴拼图全部采集完成、G0 工程与运行零报错）

## 改了什么
- `src/skeleton/galleryFixtures.ts`：新增 32 个标准图鉴构型纯数据工厂（`C01`–`C14` 对齐 `docs/03` 第 7 节，`J01`–`J18` 对齐 `docs/06` 第 4.7 节），零 `three` 依赖。
- `src/skeleton/invariants.test.ts`：新增 12 项骨架层与接缝层不变量测试（覆盖 `docs/05` 7.1 节的 `roofField`、石阶有效、柱不重复、柱落地，以及 `docs/06` 7.1 节全部 8 条 P/T/W/V/露台/腰檐/确定性断言），运行于 32 个图鉴构型 + 10 座 6 环随机岛。
- `src/render/looks/miniature/geometryInvariants.test.ts`：新增 4 项网格层几何不变量测试（台基实心、屋面水密与无退化面、无檐角占位小方块、屋面朝上与墙不穿顶）。
- `src/capture/bridge.ts`、`src/render/engine.ts`：仅扩展 `?capture=1` 采样桥接口（`loadGalleryFixture`、`setBuildCameraPreset`、`setHoverPreview`、`triggerDemoPlace`），不改变正常模式任何渲染、光照或交互行为。
- `tools/art_gate/capture.py`：新增 `--suite build_b0` 模式，自动采集全部 45 张 1080p 基线样本、生成 `B2_gallery_sheet.png` 与 `B2_gallery_joints_sheet.png` 并校验 S1 回归。
- `artifacts/gate/B0/`：落盘 `invariants_baseline.txt`、`b0_summary.json`、`gate_build_overview.txt`、`B2_gallery_sheet.png`、`B2_gallery_joints_sheet.png` 及本地 `shots/` 下 45 张 1080p 截图。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 工程门禁 | 通过 | `npm run lint`（`tsc --noEmit`）0 错误、`npm test` 10/10 通过、`npm run build` 成功（457 ms）、Playwright 运行 `errors: []` / `webgl_warnings: []` |
| B0 基线样本集 | 齐全（45 张） | `B1` 4 张（default/low/back/random）、`B2` 32 张（C01–C14 + J01–J18）+ 2 张总拼图、`B3_place` 6 帧、`B4_hover` 2 张、`S1_regression` 1 张，见 `b0_summary.json` |
| `build_overview` 统计数值（按 `06` 第 6 节暂不阻断） | 记录基线（旧版 FAIL） | `B1_build_overview`: `lum_p50=0.662`, `sat_mean=0.174`, `haze=0.528`, `detail=0.0156`；`B1_build_low`: `0.681 / 0.153 / 0.547 / 0.0185`；`B1_build_back`: `0.661 / 0.177 / 0.519 / 0.0138`；`B1_random_overview`: `0.665 / 0.160 / 0.502 / 0.0268`（见 `gate_build_overview.txt`） |
| 入画 S1 回归对照 | 记录说明 | `capture.py` 测得 `S1_regression.png` 与早期 `M1_S1_r4` 的 `SSIM = 0.972332`（因两者之间合入了 M3-T3.1/T3.2 `77106f5` 的实景建筑精细窗棂/马头墙瓦帽/河埠头护墩升级；B0 本身未修改任何入画文件） |

## 基线失败测试清单（共 16 项：3 通过 / 13 失败，详见 `invariants_baseline.txt`）

| 序号 | 测试项 | 基线状态 | 实测失败原因 | 对应后续任务卡 |
|---|---|---|---|---|
| 1 | `[05-7.1] 台基实心` | PASS（需在 B2 收紧顶面法线 y>0.5 断言） | 截图 `C01`/`C02`/`C14` 肉眼可见空心水槽台基 | B2 |
| 2 | `[05-7.1] 屋面水密与无退化三角形` | PASS | — | B1 保持 |
| 3 | `[05-7.1] 无占位几何` | **FAIL** | `C04` 檐角仍存在独立小方块占位几何（诊断项 S3） | B1 |
| 4 | `[05-7.1] 屋面朝上与墙不穿顶` | **FAIL** | 尚未使用 `roofHeightAt` 统一约束墙顶与屋面（`C06` 异常法线三角 19 个；截图 `C06`/`C08`/`C09`/`J01`/`J03`/`J06`/`J08`/`J12`/`J16` 均见白色山墙尖刺穿屋面） | B1 |
| 5 | `[05-7.1] roofField.ts 存在` | **FAIL** | 缺失 `src/skeleton/roofField.ts` | B1 |
| 6 | `[05-7.1] 石阶有效` | **FAIL** | 9 处河埠头前方 1 格或 2 格非空水面（`C10`、`C13`、随机岛 #4/#6/#8/#9） | B2 |
| 7 | `[05-7.1] 柱不重复` | **FAIL** | 吊脚柱仍逐格四柱生成，缺少角点去重元数据 `cornerVertexId` | B3 |
| 8 | `[05-7.1] 柱落地` | **FAIL** | 落水吊脚柱下端未延伸至水面以下 `-0.3` | B3 |
| 9 | `[06-7.1] 屋面类型完备 (P1–P8)` | **FAIL** | 骨架 `RoofPatch` 尚无 `pClass` 分类 | J1 |
| 10 | `[06-7.1] 屋面边缘完备 (T1–T8)` | **FAIL** | 骨架 `RoofPatch` 尚无 `edges` 与 `tClass` 分类 | J1 |
| 11 | `[06-7.1] 墙缝完备 (W1–W8)` | **FAIL** | 骨架 `WallSegment` 尚无 `wTop` / `wBottom` 分类 | J2 |
| 12 | `[06-7.1] 转角完备 (V1–V8)` | **FAIL** | 骨架尚无 `corners` 转角分类数组 | J3 |
| 13 | `[06-7.1] 无重合墙角 (V5)` | **FAIL** | `J09`/`J10` 共 10 处不同体块角点水平距离 `0.0000 < 0.10` | J3 |
| 14 | `[06-7.1] 露台可达 (P4)` | **FAIL** | `J01` 未识别为 P4 露台且高墙无开门 | J1 |
| 15 | `[06-7.1] 腰檐闭合 (W2)` | **FAIL** | `J05` 未生成闭合 W2 腰檐（实际 0 段） | J2 |
| 16 | `[06-7.1] 分类确定性` | PASS | 32 个构型两次求值完全深度相等 | 全程保持 |

## 基线图鉴拼图（截图证据）
- C01–C14 拼图：`artifacts/gate/B0/B2_gallery_sheet.png`
- J01–J18 拼图：`artifacts/gate/B0/B2_gallery_joints_sheet.png`
- 低视角演示岛：`artifacts/gate/B0/shots/B1_build_low.png`

## WARN 说明
- `B1_build_overview.png` 与 `B1_build_low.png` 触发 `lum_p5` WARN（`0.426` / `0.422` > `0.40`），符合 `docs/05` 诊断项 A2（旧版发白）。
- `S1_regression.png` 与 `M1_S1_r4` 的 SSIM 为 `0.972332`（原因见上表：中间合入了 T3.1/T3.2 实景外观升级）；后续 B1–B10 建议以本次 `B0` 之后的最新 S1 基线做 `>= 0.98` 回归校验。
