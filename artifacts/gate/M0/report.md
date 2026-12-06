# T0.5 & M0 基建阶段验收报告

## 结论
通过（M0 出口条件全部满足：G0 全绿、确定性采样重复性 SSIM = 1.000000、旧版基线截图与度量及参考机信息 `machine.md` 均已落盘）

## 改了什么
- `artifacts/gate/M0/shots/B1_build_overview.png`、`B1_random_overview.png`（本地留存，不入库大文件）。
- `artifacts/gate/M0/telemetry.json`：记录正常/采样渲染参数哈希、相机遥测、单帧耗时与重复采样 SSIM。
- `artifacts/gate/M0/gate_build_overview.txt`、`gate_tour_day_mist.txt`：旧版基线在两套门禁下的逐项度量输出。
- `artifacts/gate/M0/machine.md`：记录参考机硬件、显卡与浏览器版本。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 工程门禁 | 通过 | `tsc --noEmit` 零错误、`npm test` 10/10 通过、`vite build` 成功、`errors: []` / `webgl_warnings: []` |
| G1 确定性采样 | 通过 | `hash_match: true`（`c9e84c75`），`ssim_demo = 1.0`，`ssim_random = 1.0` |
| G2 旧版基线（`build_overview`） | 通过 | 演示岛 `lum_p50=0.622, detail=0.0245`、随机岛 `lum_p50=0.623, detail=0.0257`，全 PASS |
| G2 旧版基线（`tour_day_mist` 对照） | 预期 FAIL | `lum_p50=0.622`（过亮）、`haze=0.437`（发白偏糊）、`shadow_cool=0.14`、`lum_p5=0.363`（缺暗部锚点），清晰锚定 M1 竖切片待攻目标 |

## WARN 说明
- `telemetry.json` 中 `drawCalls: 1 / triangles: 1` 为 `EffectComposer` 末端 `OutputPass` 全屏四边形的末次 pass 统计值（`renderer.info.render` 在每次 `render()` 重置），M1 接入性能门禁 G6 时需在主 `RenderPass` 后累加统计真实场景 Draw Calls 与三角面数（已备忘）。
