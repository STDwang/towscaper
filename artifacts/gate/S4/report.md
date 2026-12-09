# S4 验收报告：天气意象（Weather Imagery）

- 核验时间：2026-12-09
- 核验分辨率：1920×1080（HeadlessChromium + SwiftShader，`?capture=1` 确定性桥接）
- 硬门禁结果：**全部通过**（47/47 视角 `10–11 DC ≤ 12`，净增 **+0 Draw Calls**，0 PointLight，控制台 `0 Errors`）

## 1. 本卡实现内容

1. **统一天气意象求解（`src/render/environmentSettings.ts`）**
   - 新增纯确定性函数 `computeWeatherImageryState(settings)`，完全复用现有 `rainIntensity / fogIntensity / windStrength / timeOfDay` 与 HUD 四套预设（`晴岚 / 烟雨 / 骤雨 / 晨雾`），不维护平行状态或冗余 UI。
   - 协同输出 `rainStreakIntensity`（斜风细雨）、`eaveDripIntensity`（檐下滴水，含浓雾轻露）、`surfaceWetness`（青石板润湿程度，轻雨即显润泽、骤雨深润、晴岚干爽）、`plumPetalDensity`（落梅密度）、`willowCatkinDensity`（柳絮密度，中大雨自动打落归零）及 `waterRippleStrength`（水面雨点涟漪强度）。

2. **细雨、檐下滴水、落梅、柳絮零增量合批（`src/render/env/weatherFx.ts` + `src/render/engine.ts`）**
   - 保持原有 2 个绘制对象不变（**+0 Draw Calls**）：
     - `weather-rain-and-eave-drips`（`LineSegments`，1 DC）：前段 `RAIN_MAX = 560` 为斜风细雨丝，后段 `EAVE_DRIP_MAX = 96` 绑定真实骨架 `eave_corner` / `rain_chain` 与坡屋面檐口中点的竖向檐下滴水线；按 `findQuadAtPoint` 区分落至青石台基（`PLINTH_HEIGHT`）或直接落水（`y = 0`，触水发声并漾起涟漪）。
     - `weather-particles-unified`（`Points`，1 DC）：通过 `aKind` 复用 4 种颗粒——雨溅水珠（`0`）、宋画胭脂淡粉落梅花瓣（`1`，绑定 `potted_plum` / `courtyard_tree` / `tree_spot` 并随风旋舞飘落）、古绢暖白绒毛柳絮（`2`，晴/薄雾微风轻浮横移）与檐尖垂滴凝珠（`3`）。
   - `setVisible(linesVisible, particlesVisible)` 支持晴日（`晴岚`）隐藏雨线但保留落梅与柳絮，保证晴日 `10 DC`、雨日 `11 DC`。

3. **宋画水墨同心雨点涟漪（`src/render/looks/miniature/silkWater.ts`）**
   - 新增 `setRippleEnabled(enabled)` 与 `uRippleStrength`，升级 `rainRipples(xz)` 为 3 层错相位同心细环（素绢亮脊 + 淡墨暗谷双色表现），替换旧版粗白点，晴日完全归零保持平镜水面。

4. **C1 雨后青石板发湿观感（`src/render/looks/miniature/buildMiniatureSkeleton.ts`）**
   - `miniatureDetailUniforms` 新增 `uWetness`，严格遵循 **C1 宋画矿物水墨设色**、禁止写实高光塑料反光：
     - 随 `uWetness` 压低屋瓦残余高光 `roofSpecular *= (1.0 - wet * 0.88)`；
     - 水平青石台基顶面（`vMode ≈ 2`）呈现逐板冷青湿润加深、深润石缝以及有机浅积水层——白昼微映天光石青色、暮夜融入克制暖金灯影晕染（`uLanternGlow`）；
     - 屋面青瓦与粉墙脚根同步随雨润微深，与整体青绿界画浑然一体。

## 2. 1080p 实测遥测汇总（`artifacts/gate/S4/telemetry.json`）

| 核验集 | 视角数 | Draw Calls | 门禁（≤12） | Console Errors |
| --- | --- | --- | --- | --- |
| 四天气预设 + 暮夜雨景对比（`demo`，`晴岚 / 烟雨 / 骤雨 / 晨雾` × `low / default` + `暮·骤雨` / `夜·烟雨` / `午·晴岚`） | 11 | **10–11** | PASS | **0** |
| 全量 36 视角基线矩阵（`demo / random_20261206 / random_20261209` × `晨 / 午 / 暮 / 夜` × `default / low / far`，`烟雨` 最重叠加态） | 36 | **10–11** | PASS | **0** |
| **合计** | **47** | **10–11** | **PASS（100%）** | **0** |

## 3. 视觉审查与精修记录

- **首轮检查**：水面宋画同心雨滴涟漪、C1 雨后湿润青石板（晴/雨对比清晰且零塑料反光）、斜风细雨与晨雾氛围均达标；发现两处可继续精进点：
  1. `落梅` 在 `low` 机位屏幕尺寸偏小（~1.5px 芯）且初始生成集中在花盆上方未拉出顺风飘带；
  2. `檐下滴水` 垂滴水丝偏短，低机位下凝珠与水线辨识度偏弱。
- **第二轮精修（`s4_r2_*.png`）**：
  - 提升落梅瓣形尺寸与宋画胭脂淡粉色阶（`#E0788F` → `#FAC9D4`），初始生成按顺风矢量预演飘移，形成自盆梅与屋檐斜落青石板与绿水的轻盈花瓣带；
  - 柔和暖绢色柳絮与羽化绒边；
  - 延长檐滴下落水丝至 `0.11–0.36` 并提升檐尖水珠清晰度。
- **终轮核验截图（`artifacts/gate/S4/shots/s4_r2_*.png`）**：
  - `s4_r2_demo_clear_low.png`：晴岚干爽暖灰青石板、无假涟漪、粉梅与暖白柳絮轻盈飘逸；
  - `s4_r2_demo_drizzle_low.png`：烟雨斜丝、檐下垂滴、宋画同心雨点涟漪与润湿青石板；
  - `s4_r2_demo_storm_low.png`：骤雨劲风、多处檐角垂滴直落石阶与湖面、深润青石板浅积水晕染、柳絮自动收敛；
  - `s4_r2_demo_dusk_storm_low.png` / `s4_r2_demo_night_drizzle_low.png`：暮夜暖窗与河灯微映湿润石板，水墨涟漪与雨丝层次通透；
  - `s4_r2_demo_mist_low.png`：晨雾轻笼，石板微露润泽。

## 4. 自动化测试验证

- `npm run lint`（`tsc --noEmit`）：通过（0 errors）。
- `npm run build`：通过。
- `npm test`：14/14 通过（含新增 S4 `computeWeatherImageryState` 四预设单调性与确定性测试）。
- 全套 12 个单测文件（含新增 `batching.test.ts` S4 统一雨丝/檐滴/落梅/柳絮 0 增量批次测试）：**82/82 通过**。
