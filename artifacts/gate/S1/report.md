# S1 门禁验收报告 — 时辰与光照（晨 / 午 / 暮 / 夜）

日期：2026-12-09
任务卡：`S1`（仅推进时辰与光照系统；未进入 S2–S6）
对齐基准：`docs/07-氛围与烟火气提案.md` 附录表、`docs/refs/concept/AI_C01_dawn.png`–`AI_C04_night.png`、C1 灯火方案（墨线窗格 + 暖金晕染，0 PointLight，Draw Calls ≤ 12）

## 1. 改动清单

1. **四时辰连续插值色盘与状态机** (`src/render/environmentSettings.ts`)
   - 定义 `晨 (0.00, 默认) → 午 (0.33) → 暮 (0.67) → 夜 (1.00)` 四时辰预设（`TIME_OF_DAY_PRESETS`）与 15 项色盘令牌（天顶/地平/雾气/云明暗/深海/水面近中远/水纹墨线/浪花/日光/上下天光补光/岸线留白），统一输出 `sunAzimuthDeg`、`sunElevationDeg`、`lightIntensity`、`nightFactor`、`windowGlow`、`lanternGlow`、`riverLanternGlow`、`smokeDensity`。
   - 新增 `applyTimeOfDayDefaults`，在切换时辰时同步更新默认太阳角度与主光强度，同时保留当前雨/雾/风天气设置。
2. **着色器统一光照与 C1 暖金灯火合批** (`src/render/looks/miniature/buildMiniatureSkeleton.ts`、`src/render/looks/miniature/silkWater.ts`、`src/render/env/atmosphere.ts`)
   - `miniatureDetailUniforms` 接入动态 `uSunDir`、`uSunColor`、`uSunIntensity`、`uSkyFillTop`、`uSkyFillBottom`、`uShoreWhite`、`uTimeOfDay`、`uWindowGlow`、`uLanternGlow`、`uRiverLanternGlow`；片元着色器将线性 Uniform 还原为感知 sRGB 空间，保持晨/午清朗、暮色暖冷对比、月夜青黛可读且不死黑。
   - 窗/门/铺面/阳台内景窗纸按确定性哈希分配暮色逐窗点亮阈值 `aEmission ∈ [0.45, 0.83]`（约 72% 错峰渐亮，28% 保持暗窗）；檐下灯笼 `aEmission = 0.90`、河灯 `aEmission = 0.96` 全部合批进入既有材质，**0 额外 Draw Call、0 PointLight**。
   - `addEmissiveQuad` 强制校验法线绕序朝外，确保建筑正面与水面镜像倒影双侧完整呈现 C1 墨线窗格暖金光晕。
   - `SilkWaterSystem.setPalette` 联动四时水面、鱼鳞墨线与浪花色；`SongSkyDome` 远山三叠随天色自然过渡（夜不泛亮青）并在深夜平滑隐去日轮。
3. **渲染引擎、存档与 HUD 联动** (`src/render/engine.ts`、`src/game/persist.ts`、`src/App.tsx`、`src/components/HudOverlay.tsx`、`src/capture/bridge.ts`)
   - `engine.ts` 移除旧版重复色盘，禁用 `nightLights` 点光源，将烟囱炊烟浓淡接入 `timeOfDay.smokeDensity`（晨 1.0 / 午 0.45 / 暮 0.95 / 夜 0.22），并在 `CaptureBridge` 暴露 `setTimeOfDay` / `setEnvironmentSettings`。
   - `persist.ts` 在存档 JSON 中持久化 `timeOfDay`（范围钳位 `[0, 1]`），旧存档缺省时默认回退 `0`（晨）；刷新页面与 TXT 导入导出均可完整恢复时辰。
   - `HudOverlay.tsx` 将天气预设（晴岚/烟雨/骤雨/晨雾）与时辰主光解耦（不再覆盖太阳高度与光照强度）；在连续时辰滑杆下方增加 `晨 / 午 / 暮 / 夜` 快捷切换按钮；左上角题签显示 `{时辰} · {天气}`，夜间竖排题款自适应月白墨色保持清晰可读。
4. **单元测试扩展** (`src/render/environmentSettings.test.ts`、`src/game/persist.test.ts`、`src/render/looks/miniature/batching.test.ts`)
   - 覆盖四时辰色盘、确定性、单调暖光曲线、边界与 `NaN` 钳位、天气保留、存档往返与旧档兼容、C1 错峰阈值分布、檐灯/河灯合批零增量以及外向 CCW 绕序防回归断言。

## 2. 验证命令与结果

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 类型检查 | `npm run lint` (`tsc --noEmit`) | 通过（0 errors） |
| 生产构建 | `npm run build` (`vite build`) | 通过 |
| 核心单测 | `npm test` | 13/13 通过 |
| 骨架/合批/几何/存档/增量性能单测 | `npx --yes tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/skeleton/invariants.test.ts src/skeleton/props.test.ts src/render/looks/miniature/geometryInvariants.test.ts src/render/looks/miniature/batching.test.ts src/game/persist.test.ts src/game/islands.test.ts src/render/cameraController.test.ts` | 60/60 通过（含 G5 ≤ 8ms） |
| 1080p 四时辰采样矩阵 | 3 岛 × 4 时辰 × 3 机位（36 视角，20 张 1080p 终轮截图 `artifacts/gate/S1/shots_r2/`） | 36/36 通过，`10–11 DC ≤ 12`，控制台 0 Error |
| 交互与存档恢复验证 | `playwright-cli` 1440×900 真实点击 `暮` → `晴岚` → `夜` → 刷新恢复 | 通过（`savedTimeOfDay: 1`、`restoredAfterReloadTod: "night"`，控制台 0 Error / 0 Warning） |

## 3. 1080p 实测性能汇总（终轮 `artifacts/gate/S1/telemetry.json`）

环境：HeadlessChromium / SwiftShader 软渲染，1920×1080，`?capture=1` 确定性步进。

| 岛屿 | 时辰 | `default` (DC / Avg ms) | `low` (DC / Avg ms) | `far` (DC / Avg ms) | 三角面 |
| --- | --- | --- | --- | --- | --- |
| `demo` (47 块) | 晨 `0.00` | `11 DC` / `1.38ms` | `11 DC` / `0.78ms` | `11 DC` / `0.98ms` | 28,048 |
| `demo` (47 块) | 午 `0.33` | `11 DC` / `0.88ms` | `11 DC` / `0.80ms` | `11 DC` / `1.14ms` | 28,048 |
| `demo` (47 块) | 暮 `0.67` | `11 DC` / `0.72ms` | `11 DC` / `0.80ms` | `11 DC` / `0.80ms` | 28,048 |
| `demo` (47 块) | 夜 `1.00` | `11 DC` / `0.56ms` | `11 DC` / `0.54ms` | `11 DC` / `0.52ms` | 28,048 |
| `random_20261206` (110 块) | 晨 / 午 / 暮 / 夜 | `11 DC` / `0.38–0.52ms` | `11 DC` / `0.42–0.72ms` | `11 DC` / `0.54–0.88ms` | 58,352 |
| `random_20261209` (52 块) | 晨 / 午 / 暮 / 夜 | `10 DC` / `0.34–0.48ms` | `10 DC` / `0.38–0.78ms` | `10 DC` / `0.38–0.80ms` | 34,642 |

- **Draw Calls 门禁**：全 36 视角恒定 `10–11 DC`（较 S0-OPT **+0 DC**，严守 `≤ 12` 红线）。
- **PointLight**：全程保持 `0` 活跃点光源，严守 C1 规范。

## 4. 视觉核图记录（对照 `AI_C01`–`AI_C04`）

- **首轮核图缺陷与即时修复**：首轮检视发现 (1) `addEmissiveQuad` 绕序向内导致建筑正面窗光被背面剔除、仅倒影可见；(2) `THREE.Color` 线性色值直接参与 sRGB 着色导致四时整体偏暗与夜色死黑；(3) 夜间左上角深墨题款对比度不足。已在终轮全部修复并增加外向绕序单元测试锁定。
- **终轮核图结果（`shots_r2/` + HUD 夜间截屏）**：
  - **晨 (`demo_dawn_default.png`)**：石绿水面清雅、粉墙明亮温润、檐角黛瓦清晰、晨间炊烟轻升，与 S0 基线及 `AI_C01_dawn.png` 一致。
  - **午 (`demo_noon_default.png`)**：高日照耀下水色更澄亮、墙面与台基明暗利落，与晨形成清晰日照高度差，贴合 `AI_C02_noon.png`。
  - **暮 (`demo_dusk_default.png` / `demo_dusk_low.png` / `random_20261206_dusk_far.png`)**：天际泛暖杏橘霞色，建筑迎光暖金与背光青灰对比柔和；窗灯按确定性阈值分批点亮（部分亮起、部分尚暗），暮间炊烟与零星河灯浮现，贴合 `AI_C03_dusk.png`。
  - **夜 (`demo_night_default.png` / `demo_night_low.png` / `random_20261206_night_far.png`)**：水面呈深邃月夜青靛，粉墙与黛瓦保持月色银灰形体层次不死黑；C1 墨线窗格与暖金晕染在建筑正面及水面倒影同步清晰呈现，檐下灯笼与河灯点缀克制，左上角月白题款与右侧册页清晰无遮挡，贴合 `AI_C04_night.png`。

## 5. 未解决问题与后续说明

- 本卡未引入阻塞项；S2（建筑体态与水面生活细节）及后续卡片留待用户确认后再逐卡推进。
- 交互与环境音频细化留待 S5 统一核验。
