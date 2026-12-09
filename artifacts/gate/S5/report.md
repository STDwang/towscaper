# S5 验收报告：声音与空间声景（Soundscape & Interaction Audio）

- 核验时间：2026-12-09
- 核验分辨率：1920×1080（HeadlessChromium + SwiftShader，`?capture=1` 确定性桥接）
- 硬门禁结果：**全部通过**（36/36 基线视角 `10–12 DC ≤ 12`，净增 **+0 Draw Calls**，0 PointLight，控制台 `0 Errors`，0 处运行时 `Math.random()`，无外部网络音频 URL）

## 1. 既有交互音效逐项核对与补全

在新增声景前，先完整审计并补全了全部交互触发点与底层缺陷：

1. **修复既有隐性缺陷**
   - 替换 `src/game/audio.ts` 全部 7 处 `Math.random()` 为确定性 `createSeededRandom(20261209)`，全模块确定性可复现。
   - 修复 `scheduleMusicStep()` 既有条件反置缺陷（此前 `if (this.bgmFailed) return` 导致本地 BGM 加载失败时程序五声古筝兜底被误跳过），现改为 `if (!this.bgmFailed && this.bgm !== null) return`。
2. **补全缺失交互音效触发点**
   - **拆块（`playDemolish`）**：补齐按层高 `y = 0..6` 定音并与落块共用同一套木鱼 + 古琴泛音五声音阶，且附带 3D 空间方位与远近衰减。
   - **落块（`playPlace`）**：扩展至完整 7 层（`y = 0..6`），并接入实时 3D 空间化；落于水面（`y = 0`）保留轻润水滴余韵。
   - **惊飞振翅（`playBirdFlutter`）**：建拆惊动邻近屋脊麻雀或水畔白鹭时，在真实鸟体坐标触发带通扑翼声与轻啼（`disturbSparrowsNearEdit`）。
   - **UI 离散点击反馈（`playUiTap`）**：补齐 `resetCameraView`（`'reset'`）、`setPhotoMode`（`'photo'`）、`save/load TXT`（`'save'`）、`晨 / 午 / 暮 / 夜` 与 `晴岚 / 烟雨 / 骤雨 / 晨雾` 预设按钮及册页开关（`'preset'` / `'default'`）；连续拖拽滑杆不重复触发噪声。
   - **HUD 文案同步**：右侧 `时辰与天气册页` 内 `海浪雨声` 升级为 `环境声景` 并更新声景导览说明。

## 2. 本卡核心声景实现

1. **纯逻辑声景引擎（`src/game/soundscape.ts`）**
   - **统一 7 层五声音阶（`PENTATONIC_7_HZ` + `computeScaleNote`）**：`y = 0..6` 严格对应 `C5 / D5 / E5 / G5 / A5 / C6 / D6`（`523.25..1174.66 Hz`），落块与拆块共源定音（拆块为沉稳低木鱼 + 柔降古琴泛音），并支持连敲音高轻度微抖避免机械感。
   - **3D 空间化映射（`computeSpatialAudioParams`）**：基于实时相机基向量（位置、右向、前向）计算声源立体声声像 `pan`（`[-0.85, +0.85]`）、距离衰减 `gain`（`[0.08, 1.0]`）与空气吸收低通截止频率 `lowpassHz`（`2200..6800 Hz`）。
   - **四时辰差异化稀疏声景与防疲劳调度（`computeAmbientEventWeights` + `selectAmbientEvent`）**：
     - **晨（`dawn`）**：远村晨鸡（`rooster`）、早雀（`morning_bird`）、乌篷橹声（`oar_splash`）、雨/浓雾时檐滴（`eave_drip`）；
     - **午（`noon`）**：巷陌梆声（`street_vendor`）、乌篷橹声（`oar_splash`）、庭雀（`morning_bird`）；
     - **暮（`dusk`）**：暮色橹声（`oar_splash`）、归鸟（`returning_bird`）、疏落梆声（`street_vendor`）；
     - **夜（`night`）**：庭院夜虫（`night_cricket`）、疏星轻橹（`oar_splash`）、夜雨檐滴（`eave_drip`，大雨自动压制虫鸣与晨鸡）；
     - **防疲劳约束**：稀疏触发间隔始终 `≥ 5.0s`（夜间隔 `6.8–13.5s`）、晨鸡与巷陌梆声禁止连续重复、空岛（`blockCount === 0`）静默无市井与村落声。

2. **Web Audio 空间合成器与引擎桥接（`src/game/audio.ts` + `src/render/engine.ts`）**
   - 所有建拆音与 7 类空间环境声均通过 `createSpatialSink`（空气低通 → 距离增益 → `StereoPannerNode`）接入总线；
   - `JiangnanEngine` 缓存真实世界挂点（檐角、庭树、巷墙、慢漂乌篷船、实时飞鸟），按 `0.25s` 节拍推进 `updateSoundscape`（零每帧分配），并通过 `CaptureBridge.getAudioDiagnostics()` 暴露只读验收遥测。

## 3. 1080p 实测遥测汇总（`artifacts/gate/S5/telemetry.json`）

### 3.1 交互音效与 7 层五声音阶验证

| 核验项 | 实测结果 | 状态 |
| --- | --- | --- |
| 册页文案与离散 UI 点击（`光照与天气设置` / `晨午暮夜` / `晴岚烟雨` / `拍照模式`） | `hasSoundscapeLabel = true`，`uiTapCount: 0 → 8` | PASS |
| 落块 7 层音阶（`y = 0..6`） | `noteIdx = [0, 1, 2, 3, 4, 5, 6]`，空间 `pan = +0.075..+0.080`，`gain = 0.504..0.541` | PASS |
| 拆块 7 层音阶（`y = 6..0`） | `noteIdx = [6, 5, 4, 3, 2, 1, 0]`，与落块同源严格对齐 | PASS |
| 建拆邻近惊飞鸟类振翅音效 | `flutterCountAfterDemoEdits = 1` | PASS |

### 3.2 四时辰 + 夜雨 60s 空间环境声景采样（`demo` 岛）

| 时段与天气 | 60s 事件数 | 事件构成 | 实测间隔区间（秒） | 立体声 Pan 范围 | 距离 Gain 范围 |
| --- | --- | --- | --- | --- | --- |
| `dawn_clear`（晨·晴，`rain=0`） | 7 | `oar_splash: 4`, `morning_bird: 2`, `rooster: 1` | **6.25 – 9.75** | `[-0.319, +0.286]` | `[0.548, 0.866]` |
| `noon_clear`（午·晴，`rain=0`） | 7 | `oar_splash: 4`, `street_vendor: 2`, `morning_bird: 1` | **7.75 – 10.50** | `[-0.137, +0.295]` | `[0.566, 0.872]` |
| `dusk_clear`（暮·晴，`rain=0`） | 7 | `oar_splash: 5`, `street_vendor: 1`, `returning_bird: 1` | **7.00 – 10.50** | `[-0.214, +0.159]` | `[0.583, 0.885]` |
| `night_clear`（夜·晴，`rain=0`） | 5 | `night_cricket: 3`, `oar_splash: 2` | **9.50 – 13.50** | `[-0.154, +0.090]` | `[0.602, 0.829]` |
| `night_rain`（夜·骤雨，`rain=0.85`） | 7 | `eave_drip: 6`, `oar_splash: 1`（夜虫已自动压制） | **6.25 – 11.75** | `[-0.331, +0.398]` | `[0.750, 0.949]` |

### 3.3 1080p 全量 36 视角基线矩阵与视觉核验

| 核验集 | 视角数 | Draw Calls | 门禁（≤12） | Max Triangles | Console Errors |
| --- | --- | --- | --- | --- | --- |
| 3 岛 × 4 时辰 × 3 机位（`demo / random_20261206 / random_20261209`） | 36 | **10–12** | **PASS（0 超标）** | 73,764 | **0** |

- **1080p 视觉截图审阅**：
  - `artifacts/gate/S5/shots/s5_demo_dusk_default.png`：暮色细雨画面、窗灯河灯、慢漂乌篷与白鹭零视觉回退；
  - `artifacts/gate/S5/shots/s5_soundscape_panel.png`：右侧 `时辰与天气册页` 中 `环境声景` 滑杆及中文导览说明排布工整、无遮挡裁切。

## 4. 自动化测试验证

- `npm run lint`（`tsc --noEmit`）：通过（0 errors）。
- `npm run build`：通过。
- 全套 13 个单测文件（含新增 `src/game/soundscape.test.ts` 4 组 S5 核心声景与空间化单测）：**86/86 通过**。
