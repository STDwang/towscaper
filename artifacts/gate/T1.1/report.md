# T1.1 阴天光照、AgX、调色、暗角、颗粒、抗锯齿、环境光遮蔽与 CC0 HDRI

## 结论
通过（CC0 阴天 HDRI 已下载登记并通过 Vite 构建加载，阴天光照、AgX、GTAO、高阈值天光 Bloom、青灰烟雨分区调色与 SMAA 已接入 `tour` 模式，G0 与 G2 `tour_day_mist` 全部 13 项指标 PASS，控制台零错误零 WebGL 警告）。

## 改了什么
- `assets/hdri/overcast_soil_puresky_1k.hdr`：自 Poly Haven 下载的 CC0 1K 阴天 HDRI（1,195,816 bytes，SHA-256 `2dbbbbb1323a8e8989db2e8306bd13099b215539e5adba41b85738a250a7904e`）。
- `assets/LICENSES.md`：登记 `overcast_soil_puresky_1k.hdr` 的名称、Poly Haven 来源 URL、CC0 1.0 授权、SHA-256 哈希与登记日期。
- `src/render/env/overcastLighting.ts`：新建阴天光照系统，通过 Three.js 0.187 `HDRLoader` + `PMREMGenerator` 加载 CC0 阴天 HDRI（附物理级阴天 PMREM 回退），配置极柔弱冷青灰平行辅光（`shadow.radius = 6.0`）、青灰半球光与无暖阳阴天天空穹顶，严禁暖光源与硬阴影。
- `src/render/post/cinePost.ts`：新建 `tour` 模式电影级后处理管线（4x MSAA `HalfFloatType` RenderTarget、`RenderPass`、`GTAOPass` 接触阴影、高阈值低强度 `UnrealBloomPass`、`OutputPass` [AgX + sRGB]、`CineGradeShader` [青灰烟雨分区调色/梅红色相保护/轻暗角/确定性细胶片颗粒]、`SMAAPass` 抗锯齿）。
- `src/render/engine.ts`：仅接入 `tour` 模式的阴天光照、`cinePost` 后处理、旧版灯笼/暖光隐藏与 `ready` Promise（同步挂载至 `window.__JIANGNAN_CAPTURE__.ready`），`build` 模式保持原样。
- `artifacts/gate/T1.1/`：本交付报告、`telemetry.json`、`measure.json` 与自测截图 `shots/t1_1_tour_check.png`。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 | 通过 | `npm run lint`（`tsc --noEmit` 零错误）、`npm test`（10/10 通过）、`npm run build`（成功，`overcast_soil_puresky_1k.hdr` 已打包至 `dist/assets/`）、Playwright 运行零 `console.error` / 零 WebGL 警告、CC0 素材已登记至 `assets/LICENSES.md` |
| G1 | 部分运行（哈希一致性通过） | `normal_build_hash = c9e84c75` 与 `capture_build_hash = c9e84c75` 一致（见 `artifacts/gate/T1.1/telemetry.json`）；全量标准样本集重复性校验待 M1 镜头/置景合入后运行 |
| G2 | 通过（13/13 PASS） | `artifacts/gate/T1.1/measure.json`：`lum_p5=0.214`、`lum_p50=0.361`、`lum_p95=0.413`、`crush_pct=0.0`、`clip_hi_pct=0.0`、`sat_mean=0.342`、`neon_pct=0.0`、`lantern_pct=0.0`、`shadow_cool=0.1`、`haze=0.236`、`detail=0.0197`、`flat_pct=81.3`、`palette_de=6.89`、`vignette_drop=-0.046` |
| G3 | 未运行 | T1.1 仅负责基础光照与后处理，未含四类意象开关与镜头原型系统（属后续 T1.x / M4 任务卡） |
| G4 | 未运行 | T1.1 阶段尚未替换实景建筑材质、梅树置景与 S1 镜头构图，按流程由独立评审在 M1 竖切片合拢后执行 |
| G5 | 未运行 | T1.1 不涉及搭建玩法与骨架重构 |
| G6 | 未运行 | 参考机全镜头 1% 低帧与显存性能门禁在里程碑结束时统一测量（本次 1080p tour 单帧耗时 `frameMs=66.6ms`，见 `telemetry.json`） |

## WARN 说明
无 WARN 项触发（`tour_day_mist` 全部 13 项指标均为 PASS）。

## 评审意见（原文）
未运行（T1.1 尚未合入 S1 实景材质与梅树置景，独立参考图对照评审在 M1 竖切片合拢后进行）。

## 截图
- `artifacts/gate/T1.1/shots/t1_1_tour_check.png`

## 遗留问题
- `tour` 模式下当前仍显示搭建态 HUD 与旧版素模建筑/默认俯视镜头，待后续 M1 竖切片任务卡（材质、梅树置景、S1 镜头、HUD 隐藏）接入后联动完善。
- `shadow_cool = 0.100` 贴近门禁上限 `0.100`，在后续替换实景深色 PBR 材质（瓦、湿木、梅干）后需结合实景画面一并复测并微调 `CineGradeShader` 暗部青冷权重。
