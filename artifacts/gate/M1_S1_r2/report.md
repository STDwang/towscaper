# M1 单镜头竖切片（T1.7 + T1.8 · S1 梅枝掩舟）终审交付报告

## 结论
有条件通过（G0 全绿、G2 `S1_plum_boat` 14/14 全部 PASS 零 WARN；G3 `petals`/`fogCards`/`ripples` 开关与动态全过，`rain` 开关差异 `0.50%` 略低于 `0.80%`；已生成 `compare_S1_plum_boat.png` 提交用户终审拍板）

## 改了什么
- `src/render/imagery/cineImagery.ts`（T1.7）：实现淅沥细雨丝 + 檐口垂滴、空中翻转飘落与水面聚簇漂浮梅瓣、屋顶软边炊烟，支持 `setFlags` 逐项开关。
- `src/tour/s1SliceScene.ts`（T1.8）：通过 `evaluateSkeleton` + `buildCineLook` 渲染 C14 沿河实景街屋，装配左下岸石、临水老梅与前景梅枝、中景木船、右缘暗铜莲花雨链、贴水流动低雾团及 S1 等效 50mm 慢速横移相机。
- `src/render/engine.ts`、`src/capture/bridge.ts`：接通 `gotoShot('S1', tSec)` 与完整 `setImagery` 5 项开关；`tour` 曝光校准至 `0.78`。
- `src/render/env/cineWater.ts`：调柔雨滴涟漪高光环系数（`0.48 → 0.18`），去除生硬白圈感。
- `tools/art_gate/capture_s1.py`：新增 M1-S1 专用 1920×1080 采样与意象开关采集脚本。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 工程门禁 | 通过 | `tsc --noEmit` 零错误、`vite build` 成功、`errors: []`、`webgl_warnings: []` |
| G2 `S1_plum_boat` | **14/14 PASS** | `lum_p5=0.096`、`lum_p50=0.304`、`lum_p95=0.500`、`haze=0.183`、`plum_pct=4.71%`、`palette_de=6.25`、`sat_mean=0.231`、`shadow_cool=0.018`（见 `gate_s1.txt`） |
| G3 意象开关与动态 | 4/5 通过 | `motion_pct=24.92%`（≤30%）、`petals=1.13%`（≥0.5%）、`fogCards=46.97%`（≥4%）、`ripples=2.21%`（≥1%）；`rain=0.50%`（略低于 `0.80%`） |
| G4 参考图对照 | 待用户终审 | `artifacts/gate/M1_S1_r2/compare_S1_plum_boat.png`（左 `r01` / 右 r2 新版 / 下 r1 旧版） |

## 诚实列出与 `r01` 的 Top 3 剩余差距（供终审参考）
1. **浅景深（DOF）尚未接入**：右缘莲花雨链与前景梅枝目前清晰锐利，接入 Bokeh/DOF 轻微虚化前景后电影感会明显再跳一档。
2. **贴水雾团边界偏平直**：水岸中段雾片横排略显平整，可改为多尺度不规则团块叠加拉出更自然的雾气流动层次。
3. **梅花尺寸与细枝密度**：当前单朵梅花略偏大、细枝疏密还可再收小 25% 并加密末梢小枝，更贴近 `r01` 繁密碎花剪影；同时微调雨丝可见度补齐 `rain diff_pct ≥ 0.8%`。
