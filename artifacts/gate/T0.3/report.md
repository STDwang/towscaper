# T0.3 确定性采样桥与 capture.py 落地

## 结论
通过（连续两次独立确定性采样 SSIM = 1.000000 ≥ 0.995，正常/采样模式渲染参数哈希一致，控制台零报错）

## 改了什么
- `src/capture/bridge.ts`：定义 `CaptureBridge` / `CaptureTelemetry` 接口并实现 `attachCaptureBridge`（仅 `?capture=1` 生效，暴露 `ready`、`loadIsland`、`setMode`、`step`、`getTelemetry` 及 M1~M4 契约占位）。
- `src/render/engine.ts`：在 `?capture=1` 时自动注入固定种子 `createSeededRandom(20261206)` 与 `manualClock`；新增 `computeRenderParamsHash()`、`loadIslandByKind()`、`setViewMode()`、`getCaptureTelemetry()`。
- `tools/art_gate/capture.py`：实现本地 `vite preview` 拉起、正常/采样模式 `renderParamsHash` 对比、演示岛与随机岛 1920×1080 采帧、连续重复采样 SSIM 断言及显卡/系统硬件信息采集。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 工程门禁 | 通过 | `tsc --noEmit` 零错误、`npm test` 10/10 通过、`vite build` 成功、运行 `errors: []` / `webgl_warnings: []` |
| G1 采样一致性 | 通过 | `normal_render_hash = c9e84c75` == `capture_render_hash = c9e84c75`（`hash_match: true`） |
| G1 重复性断言 | 通过 | `ssim_demo = 1.0`，`ssim_random = 1.0`（门槛 ≥ 0.995），见 `artifacts/gate/T0.3/telemetry.json` |

## WARN 说明
- 无。
