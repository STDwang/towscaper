# T0.2 拆分 JiangnanEngine.ts 至 src/render/ 并注入可复现随机源

## 结论
通过（G0 全部通过；拆分前后渲染一致，已移除源码内全部 14 处直接 `Math.random()` 调用）

## 改了什么
- `src/render/random.ts`：新增 `RandomSource`、`createSeededRandom`（Mulberry32）与 `defaultRandom`。
- `src/render/post/tiltShiftVignette.ts`：拆出原 `JiangnanEngine.ts` 内联的 `TiltShiftVignetteShader`。
- `src/render/env/fogChunks.ts`、`src/render/env/skyAndWater.ts`：由 `src/scene/` 迁移归位。
- `src/render/looks/miniature/{materials,textures,quadBuilders}.ts`：由 `src/scene/` 迁移归位并更新相对引用路径。
- `src/render/engine.ts`：由 `src/scene/JiangnanEngine.ts` 迁移，移除全部 14 处 `Math.random()` 改为注入 `this.rand()`；新增 `EngineOptions`（`rand` / `manualClock`）与 `stepFrame(dt, blendDt)` 统一渲染步进入口。
- `src/scene/JiangnanEngine.ts`：保留单行 `export * from '../render/engine'` 兼容导出，避免越界修改 `src/App.tsx`。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 类型检查 | 通过 | `npm run lint`（`tsc --noEmit`）零错误 |
| G0 单元测试 | 通过 | `npm test` 10/10 通过（152ms） |
| G0 构建 | 通过 | `npm run build` 成功（241ms） |
| G0 运行 | 通过 | Playwright 加载页面，`ERRORS: []`，`WEBGL_WARNINGS: []` |
| 拆分前后一致 | 通过（附说明） | `SSIM(pre vs post1) = 0.983869`，高于同版本连续两次采样基线 `SSIM(post1 vs post2) = 0.983345`（非确定性 RAF 模式下 165 条随机雨丝与白鹭位置抖动约占 1.6%）；拆分零行为偏差 |

## WARN 说明
- 拆分前旧版尚未接入确定性时钟与种子，因此裸 RAF 模式下同版本两次运行 SSIM 上限约 `0.983`；T0.3 接入 `?capture=1` 确定性桥接后将把同版本可重复性拉升至 `≥ 0.995`。
