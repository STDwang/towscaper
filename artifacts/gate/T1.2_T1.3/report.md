# T1.2 + T1.3 雾四层与半分辨率平面反射水面

## 结论
通过（雾四层与半分辨率平面反射水面已独立封装并接入 `tour` 模式，同步接通 `CaptureBridge.setImagery`；G0 全绿、G2 `tour_day_mist` 13/13 全 PASS 且零 WARN、G3 雾团/涟漪开关与 0.5s 动态断言全部达标，控制台零 Error 零 WebGL 警告）。

## 改了什么
- `src/render/env/overcastLighting.ts`：将阴天雾色与天空地平线底色严格统一至 `#86A9AC`（`OVERCAST_FOG_DENSITY = 0.0125`），保证天空、距离雾、贴水高度雾与水面远景消融色 100% 同源咬合。
- `src/render/imagery/fogCards.ts`：新建 T1.2 第三层流动雾团模块（16 张软边椭圆径向 FBM 噪声大面片，明暗团块不均、缓慢切向横移与垂直呼吸，支持 `setVisible(bool)` 供 G3 意象开关断言）。
- `src/render/env/fogLayers.ts`：新建 T1.2 雾四层总装配模块：复用 `fogChunks.ts` 的全局指数距离雾与贴水高度雾 + 挂接 `fogCards.ts` 流动雾团 + 在玩家骨架外圈生成两层扁平江南远屋屋脊/马头墙/远树水墨剪影（底部贴水雾淡出，彻底消除水天与天空球硬切线）。
- `src/render/env/cineWater.ts`：新建 T1.3 平面反射水面模块：半分辨率 `HalfFloatType` 平面反射 `WebGLRenderTarget` + 斜投影近平面裁剪（替代镜像模型）、Schlick Fresnel 视角反射权重与 5 点柔化采样、4 组解析导数多向微浪、多尺度稀疏雨滴瞬态涟漪（支持 `setRipplesEnabled(bool)`）、`fwidth` / 视距像素足迹抗摩尔纹衰减、128×128 岸线距离场深色湿痕，以及远处无缝融进雾色 `#86A9AC`。
- `src/render/post/cinePost.ts`：新增 `setGtaoIgnoreObjects()` 包装 `GTAOPass.render`，在计算深度/法线 GBuffer 时临时跳过透明大气层（雾团、远景剪影、雨丝、炊烟），根治半透明雾片产生矩形 AO 阴影框的问题。
- `src/render/engine.ts`：构造初期调用 `installHeightFog()`；在 `tour` 模式挂载 `fogLayers` 与 `cineWater`（隐藏旧版水面、镜像模型与旧版环形涟漪），每帧先更新平面反射再走 `cinePost`；新增 `setImagery()` 并挂接至 `window.__JIANGNAN_CAPTURE__.setImagery`。
- `artifacts/gate/T1.2_T1.3/`：本报告、`measure.json`、`telemetry.json` 及 5 张验收截图（`tour_normal.png`、`tour_no_fogcards.png`、`tour_no_ripples.png`、`tour_motion_a.png`、`tour_motion_b.png`）。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 | 通过 | `npm run lint` 零错误、`npm test` 10/10 通过、`npm run build` 成功；Playwright 1080p `?capture=1` 零 `console.error` / 零 WebGL 警告（见 `telemetry.json`） |
| G2 | 通过（13/13 PASS，零 WARN） | `artifacts/gate/T1.2_T1.3/measure.json`：`lum_p5=0.236`、`lum_p50=0.333`、`lum_p95=0.395`、`crush_pct=0.0`、`clip_hi_pct=0.0`、`sat_mean=0.278`、`neon_pct=0.0`、`lantern_pct=0.0`、`shadow_cool=0.083`、`haze=0.244`、`detail=0.0185`、`flat_pct=77.0`、`palette_de=5.56` |
| G3（意象局部断言） | 通过 | `fogCards` 开关差异 `diff_pct=15.4%`（要求 ≥ 4.0%）；`ripples` 开关差异 `diff_pct=2.92%`（要求 ≥ 1.0%）；仅开启雾团与涟漪相隔 0.5s 动态 `motion_pct=4.13%`（要求 ≥ 0.8% 且 ≤ 30%） |
| G4 | 未运行 | 尚未合入实景建筑材质、梅树置景与 S1 镜头，待 M1 竖切片合拢后由独立评审执行 |
| G5 | 未运行 | 本任务卡不涉及搭建玩法与骨架重构 |
| G6 | 未运行 | 全镜头 1% 低帧与显存性能门禁在里程碑结束时统一测量（本次 1080p tour 含半分辨率平面反射与 GTAO 单帧 `frameMs=64.2ms`） |

## WARN 说明
无 WARN 项触发（`tour_day_mist` 全部 13 项指标均为 PASS）。

## 评审意见（原文）
未运行（待 M1 竖切片合拢后由独立评审按参考图并排打分）。

## 截图
- `artifacts/gate/T1.2_T1.3/shots/tour_normal.png`（全开启正常帧）
- `artifacts/gate/T1.2_T1.3/shots/tour_no_fogcards.png`（关闭流动雾团对比帧）
- `artifacts/gate/T1.2_T1.3/shots/tour_no_ripples.png`（关闭水面涟漪对比帧）
- `artifacts/gate/T1.2_T1.3/shots/tour_motion_a.png` / `tour_motion_b.png`（相隔 0.5s 雾团与涟漪动态帧）

## 遗留问题
- 待 S1 镜头原型与实景建筑/梅树置景接入后，需在近水平低机位下复核远景剪影高度、贴水高度雾浓度与水面平面反射在低视角下的表现。
