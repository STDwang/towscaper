# M1 单镜头竖切片 r3 精修终审报告（S1 梅枝掩舟）

## 结论
通过（G0 全绿、G2 `S1_plum_boat` 14/14 全 PASS 零 WARN、G3 全部 5 项意象开关与动态断言 100% PASS；r3 视觉全面胜出 r2，交付用户终审拍板进入 M2-T2.4 / M3）

## 改了什么
- `src/render/post/cinePost.ts`、`src/render/engine.ts`：接入带透明大气层深度隔离的物理浅景深 `BokehPass`（S1 锁定中景木船 `focus=4.85m`，柔和虚化前景雨链与近景枝叶）。
- `src/tour/s1SliceScene.ts`：重写 `createWaterMistTexture()` 为 18 团多尺度确定性云雾斑块叠加，7 团贴水雾高低错落排布并留出船身/倒影呼吸窗口，彻底消除平直雾墙感。
- `src/render/dressing/plumTree.ts`：默认花朵缩放收小至 `0.72` 并加密 2/3 级末梢细枝与聚簇碎花，大幅提升 `r01` 式繁密剪影质感。
- `src/render/imagery/cineImagery.ts`：细雨丝增至 620 条并聚焦相机前方 0.7~6.3m 视锥，兼顾自然细雨感与 G3 门禁。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 工程与运行 | **PASS** | `tsc` 0 错误、`vite build` 291ms、`errors: []`、`webgl_warnings: []` |
| G2 `S1_plum_boat` | **14/14 PASS** | `lum_p5=0.093`、`lum_p50=0.286`、`lum_p95=0.497`、`haze=0.172`、`plum_pct=3.48%`、`palette_de=6.49`、`sat_mean=0.224`、`shadow_cool=0.017`（见 `gate_s1.txt`） |
| G3 意象开关与动态 | **5/5 PASS** | `rain=3.05%`（≥0.8%）、`petals=0.93%`（≥0.5%）、`fogCards=43.5%`（≥4%）、`ripples=2.33%`（≥1%）、`motion_pct=29.12%`（≤30%） |
| G4 参考图对照 | r3 胜出 r2 | `artifacts/gate/M1_S1_r3/compare_S1_plum_boat.png` |

## WARN 说明
- 无（全项零 WARN）。
