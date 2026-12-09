# S6 验收报告：落块反馈链（Placement Feedback Chain）

- 核验时间：2026-12-09
- 核验分辨率：1920×1080（HeadlessChromium + SwiftShader，`?capture=1` 确定性桥接）
- 硬门禁结果：**全部通过**（36/36 基线视角 `10–12 DC ≤ 12`，20 次高频连点压测峰值 `10 DC ≤ 12`，净增 **+0 Draw Calls**，0 PointLight，控制台 `0 Errors`，0 处新增 `Math.random()`）

## 1. 本卡实现内容

1. **纯逻辑确定性反馈链控制器（`src/game/placementChain.ts`）**
   - 完整串起四段确定性时序链（零 `Math.random()`、零 Three.js 依赖、可独立单测）：
     1. **`t = 0.00s` 新块落下**：落墨弹性缩放（`0.85 → 1.04 → 1.0`）+ 邻格微弹 + 7 层五声空间音效；
     2. **`t = 0.00s` 附近的鸟惊飞**：`disturbSparrowsNearEdit` 惊起邻近停歇的麻雀（半径 `3.6`）或白鹭（半径 `4.2`；若近距无鸟则轻惊 `5.8` 格内最近一只而不惊动全岛），同步播放 3D 空间振翅声；
     3. **`t = 0.14s..0.94s` 邻居的窗亮一下**：`selectNeighborWindowTarget` 确定性选取邻屋可见窗/门/铺面开洞（优先 `massId` 不同或水平距离 `≥ 0.72` 的邻屋，孤岛退回本栋外墙），以平滑包络曲线柔和亮起再淡去；
     4. **`t = 0.50s..0.84s` 0.5 秒后长出一件生活小物**：`selectNewlyGrownProps` 严格对比落块前后确定性 `evaluateLifeProps` 差异键 `lifePropKey`，对距离最近、最具「有人搬进来」家居烟火气的最多 2 件新增小物调度 `+0.50s` 延迟破土萌发。
   - **快速连点防堆积硬上限**：
     - 邻窗暖亮槽位 `MAX_ACTIVE_WINDOW_FLASHES = 4`（同窗平滑刷新、超限淘汰最早槽位）；
     - 延迟萌发小物 `MAX_ACTIVE_PROP_SPROUTS = 6`（超限时最早条目立即定型为已完成态，不堆积队列）；
     - 同步在 `JiangnanEngine` 封顶活跃逐块动画 `MAX_ACTIVE_CELL_ANIMS = 12` 与脉冲 `MAX_ACTIVE_PULSES = 6`。

2. **零增量 GPU 着色器联动（`src/render/looks/miniature/buildMiniatureSkeleton.ts` + `src/render/looks/miniature/inkLinePass.ts`）**
   - **邻窗轻亮（+0 DC、0 PointLight）**：`miniatureDetailUniforms` 新增 4 槽 `uWindowFlash[4]`（`vec4(x, y, z, intensity)`），所有开洞均写入内景窗纸面片（常暗窗 `aEmission = 0.20`，平时完全剔除、仅在 S6 邻窗亮一下时点亮）；白昼呈现柔和暖金窗光，暮夜在既有窗灯基础上温和提亮。
   - **+0.50s 延迟萌发（+0 DC，墨线与填色完全同步）**：扩展既有 `aBirth.y` 新增 `mode = 4`（刚性小物破土）与 `mode = 5`（晾衣架破土后无缝接续微风摆动）；在 `uTime < sproutStart` 期间于主矿物着色器与 `InkLinePass` 离屏 G-Buffer 双端 `discard`，确保 `0.00s..0.50s` 期间无残留填色与墨线，到点后自 `supportY` 锚点弹性长出（`0.001 → 1.08 → 1.0`）。

3. **引擎与采样桥接入（`src/render/engine.ts` + `src/capture/bridge.ts`）**
   - 玩家点击落块（`performAction`）与确定性采样编辑（`applyCaptureEdits`）共用同一条 S6 反馈链；
   - 每帧零分配同步 `uWindowFlash[4]` uniform；切岛与清空时重置队列；
   - `CaptureBridge` 暴露只读 `getPlacementChainDiagnostics()`、`getLifeTraceSummary()` 与 `clearIsland()` 支撑自动化验收。

## 2. 1080p 实测遥测汇总（`artifacts/gate/S6/telemetry.json`）

### 2.1 四段反馈链实时核验（`demo` 岛，`晨·晴`，低机位连续 3 次前景落块）

| 落块序号 | 惊飞鸟类 | 邻窗暖亮触发 | 0.50s 延迟萌发小物 | 过程 Draw Calls | `+1.56s` 归零收敛 |
| --- | --- | --- | --- | --- | --- |
| 第 1 块 | PASS（累计 1） | PASS（累计 1） | `eave_lantern`（累计 1） | **10** | 0 活跃窗闪 / 0 活跃萌发 |
| 第 2 块 | PASS（累计 2） | PASS（累计 2） | `drying_rack`（累计 2） | **10** | 0 活跃窗闪 / 0 活跃萌发 |
| 第 3 块 | PASS（累计 3） | PASS（累计 3） | `river_lantern`（累计 3） | **10** | 0 活跃窗闪 / 0 活跃萌发 |

### 2.2 高频连点防堆积压测（`0.05s` 间隔连点 20 块）

| 指标 | 实测峰值 | 约束上限 | 状态 |
| --- | --- | --- | --- |
| 活跃邻窗暖亮数（`peakActiveFlashes`） | **4** | ≤ 4 | PASS |
| 活跃延迟萌发小物数（`peakActiveSprouts`） | **4** | ≤ 6 | PASS |
| 连点期间最高 Draw Calls | **10** | ≤ 12 | PASS |
| 静置 `2.0s` 后残留活跃动画 | **0 / 0** | 0 | PASS |

### 2.3 「随手搭 10 块」四时辰验收（空岛现搭 10 块）

| 时辰 | 块数 | Draw Calls | 已长出生活痕迹种类（≥ 5 类） | 计数 | 状态 |
| --- | --- | --- | --- | --- | --- |
| `晨 (0.00)` | 10 | **10** | `boat`、`drying_rack`、`eave_lantern`、`river_lantern`、`stone_railing` + 生灵（白鹭/行伞人/乌篷船等 10 实例） | **6 类** | PASS |
| `午 (0.33)` | 10 | **9–10** | 同上 6 类 | **6 类** | PASS |
| `暮 (0.67)` | 10 | **10** | 同上 6 类（檐灯、河灯、窗灯渐亮） | **6 类** | PASS |
| `夜 (1.00)` | 10 | **10** | 同上 6 类（靛青夜色暖窗倒影） | **6 类** | PASS |

### 2.4 全量 36 视角基线矩阵（3 岛 × 4 时辰 × 3 机位）

| 核验集 | 视角数 | Draw Calls | 门禁（≤12） | Max Triangles | Console Errors |
| --- | --- | --- | --- | --- | --- |
| `demo / random_20261206 / random_20261209` × `晨 / 午 / 暮 / 夜` × `default / low / far` | 36 | **10–12** | **PASS（0 超标）** | 73,848 | **0** |

## 3. 1080p 视觉核图记录

- **四帧反馈链实拍序列（`artifacts/gate/S6/motion/`）**：
  - `s6_chain_t0_before.png`：落块前，中景二层邻窗为晨间暗玻璃，前景待建空位无露台；
  - `s6_chain_t1_flash_startle.png`（`+0.34s`）：新块落成红栏露台，正后方邻屋二层窗棂清晰亮起 C1 暖金光晕，露台此时仍为空白（严守 0.50s 延迟且无杂散墨线）；
  - `s6_chain_t2_sprout_072s.png`（`+0.72s`）：露台上精准长出竹架蓝布晾衣杆与檐下红灯笼，邻窗暖光柔和回落；
  - `s6_chain_t3_settled_157s.png`（`+1.57s`）：邻窗复归暗窗、惊飞雀鸟滑翔高空、新长出的蓝布衣衫随微风轻摆定型。
- **「随手搭 10 块」四时辰实拍（`artifacts/gate/S6/shots/s6_tenblock_*.png`）**：
  - `s6_tenblock_dawn.png` / `s6_tenblock_noon.png` / `s6_tenblock_dusk.png` / `s6_tenblock_night.png`：仅 10 块即可在四个时辰清晰辨认连续石栏杆、停泊与慢漂乌篷船、撑油纸伞行人、停栏白鹭、檐灯/河灯与水墨暖窗倒影，无悬空、无穿模、无糊雾。

## 4. 自动化测试验证

- `npm run lint`（`tsc --noEmit`）：通过（0 errors）。
- `npm run build`：通过。
- `npm test`：14/14 通过。
- 全套 14 个单测文件（含新增 S6 `src/game/placementChain.test.ts` 4 组确定性/防堆积/0 增批/随手搭 10 块测试）：**90/90 通过**。
