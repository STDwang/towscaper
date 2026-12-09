# S2 验收报告：生活自生（`src/skeleton/props.ts` 扩展与零新增批次呈现）

生成时间：2026-12-09  
对照规范：`docs/prompts/氛围与烟火气升级-总控提示词.md`（S2 任务卡）、`docs/refs/concept/AI_C13_alley.png`、`docs/refs/concept/AI_C20_props_sheet.png`

---

## 1. 交付摘要

1. **确定性生活自生规则与封顶契约（`src/skeleton/props.ts`）**
   - 导出 `LIFE_PROP_SPECS` 规范表，完整覆盖 12 类江南生活细节，全部由 `hashFloat` / `hashChance` 确定性驱动（零 `Math.random()`），按优先级与最小间距去重并严格遵守 `maxCount` 封顶。
   - 全部小物统一携带 `supportY` 承托面高度字段，强制满足不悬空断言 `|pos.y - supportY| <= 0.025`。
   - 将原本分散在 `buildMiniatureSkeleton.ts` 中的门楣灯笼与河灯统一收拢至 `props.ts`（`eave_lantern`、`river_lantern`），成为单一确定性事实来源。

2. **零新增 Draw Calls 复合造型与微风着色器动画（`src/render/looks/miniature/buildMiniatureSkeleton.ts`、`inkLinePass.ts`、`engine.ts`）**
   - **炊烟与屋顶砖烟囱**：严格绑定 R19 `Anchor(kind: 'chimney')`，每座烟囱生成嵌入坡屋面的粉墙小砖烟囱 + 黛青瓦帽，与 `chimney-smoke-instanced`（单 `InstancedMesh`、每囱 9 朵 Fresnel 柔边水墨烟羽）一一对应；无烟囱屋顶绝不冒烟，浓淡随四时辰 `smokeDensity` 变化（晨 `1.0` / 午 `0.45` / 暮 `0.95` / 夜 `0.22`）并顺风飘散。
   - **微风轻摆晾衣（0 新增 Draw Calls）**：在 `createMineralPigmentMaterial` 与 `InkLinePass` G-Buffer 着色器同步新增 `aBirth.y = 3` 微风模式（`uWindStrength` / `uWindDir`），锚定竹竿挂线高程，布幅下摆随风柔和飘动且墨线与倒影完全同步；覆盖 **P4 露台晾衣架**、**巷子临街窗外挑竿晾衣（`window_pole`）** 与 **一层临街晾衣架**。
   - **日常小物升级**：青釉盆梅（曲折墨梅干枝 + 粉白梅朵）、堆叠坛罐（鼓腹酱釉/青釉陶坛 + 扎口素布盖）、江南竹椅（细竹四腿、扶手、竹条坐面与微倾靠背）。
   - **檐角/凹角/门楣灯笼（`eave_lantern`）与荷花河灯（`river_lantern`）**：灯笼挂于飞檐底、V3 凹角与门楣，白昼呈宋画朱红素衣、暮/夜渐染暖金（0 PointLight）；荷花河灯浮于岛周平静水面且避让乌篷船（`>= 0.85`），晨/午在主材质与墨线 G-Buffer 双重 `discard`（零残留墨线轮廓），暮后暖光浮现。

---

## 2. 生活自生规则、概率与数量上限表（`LIFE_PROP_SPECS`）

| 类别 (`kind`) | 中文名 | 骨架触发条件 | 确定性概率 | 数量上限 (`maxCount`) | 最小防重叠间距 | 承托面 (`supportY`) |
| --- | --- | --- | --- | ---: | ---: | --- |
| `stone_railing` | 连续石栏杆 | 空台基临水边（非河埠头，边长 `>= 0.35`） | 60% 区域聚类 + 两端连续补全 | 28 | 0 | `plinth.height` |
| `courtyard_tree` | 庭院青绿小树 | R18 天井院必生 + 空台基非埠头角位 | 天井院 100% / 空台基 5.25% | 12 | 0.55 | `plinth.height` |
| `potted_plant` | 石绿盆栽 | 空台基非埠头角位 + P4 露台角位 | 空台基 7% / P4 露台 18% | 14 | 0.36 | `plinth.height` / `roof.baseY` |
| `potted_plum` | 青釉盆梅 | 空台基角位 + P4 露台角位 + 一层临街墙角 | 空台基 9% / 露台 36% / 街墙 9% | 12 | 0.42 | `plinth.height` / `roof.baseY` / `wall.a.y` |
| `water_jar` | 堆叠坛罐 | 一层临街无门外墙根 + 河埠头一侧台基角位 | 临街墙 14% / 埠头角位 32% | 14 | 0.42 | `wall.a.y` / `plinth.height` |
| `bamboo_chair` | 江南竹椅 | 一层临街无门外墙根 + P4 露台 + 邻街空台基 | 临街墙 12% / 露台 34% / 空台基 7% | 10 | 0.46 | `wall.a.y` / `roof.baseY` / `plinth.height` |
| `bench` | 木条凳 | 一层临街无门外墙根（墙长 `>= 0.72`） | 10% | 10 | 0.52 | `wall.a.y` |
| `drying_rack` | 微风晾衣 | P4 露台 + 临街巷子开窗外侧 + 一层临街墙根 | 露台 48% / 巷窗 28% / 街墙 11% | 14 | 0.58 | `roof.baseY` / 窗台高 / `wall.a.y` |
| `stone_lantern` | 河埠头石灯 | 河埠头边角空台基内收 0.14 处 | 50% | 8 | 0.55 | `plinth.height` |
| `eave_lantern` | 檐角/凹角/门楣灯笼 | `eave_corner` 挂点 + V3 凹角 + 门/铺面上楣 | 檐角 26% / 凹角 48% / 门铺 58% | 18 | 0.72 | 檐底 / 门楣挂点高 |
| `river_lantern` | 荷花河灯 | 岛周 `boat_spot` 外延平静水面（避让船 `>= 0.85`） | 24%（仅岛上有建筑时生效，仅暮后显影） | 8 | 1.05 | `0`（水面） |
| `boat` | 乌篷小船 | 河埠头外侧水面（沿 `outward` 偏移 0.92） | 50% | 6 | 1.15 | `0`（水面） |

> 补充：**屋顶砖烟囱与炊烟**由 R19 `Anchor(kind: 'chimney')` 严格驱动（每个体块屋面每满 6 格生成 1 座烟囱；不足 6 格屋面如 `random_20261209` 与 10 块随手搭聚落均为 0 烟囱、0 炊烟）。

---

## 3. 1080p 遥测与性能门禁（`artifacts/gate/S2/telemetry.json`）

- 测试环境：Headless Chromium / SwiftShader 1920×1080，`?capture=1` 确定性采样桥。
- 矩阵规模：3 座岛（`demo`、`random_20261206`、`random_20261209`）× 4 时辰（晨 `0.0` / 午 `0.35` / 暮 `0.68` / 夜 `1.0`）× 3 机位（`default` / `low` / `far`）= **36 视角**。
- **Draw Calls**：全 36 视角实测 **`10–12 DC`**（超门禁视角数 **`0 / 36`**，严守 `≤ 12`）。
- **三角形数**：`32,452 – 62,924`（较 S1 保持轻量可控）。
- **活跃 PointLight**：`0`。
- **控制台错误**：`0 Errors, 0 Warnings`。
- **实时落块交互（`triggerDemoPlace`）**：`ok: true`，`drawCalls: 11`，落块后原有小物自动让位，其余小物零悬空零穿模。

### 样本岛屿小物分布统计
- `demo`（47 块，1 烟囱）：总计 37 件（石栏杆 5、石灯 2、乌篷船 5、巷窗晾衣 5、盆梅 2、坛罐 1、檐灯 10、荷花河灯 7）。
- `random_20261206`（110 块，3 烟囱）：总计 48 件（石栏杆 4、庭院小树 2、石灯 1、乌篷船 6、晾衣 4［3 巷窗 + 1 露台］、盆梅 1、坛罐 2、竹椅 2、檐灯 18、荷花河灯 8）。
- `random_20261209`（52 块，0 烟囱）：总计 50 件（石栏杆 10、石灯 3、乌篷船 6、晾衣 4［2 巷窗 + 1 露台 + 1 街边］、坛罐 1、檐灯 18、荷花河灯 8）。

---

## 4. 两轮视觉核验与问题修复记录

- **R1 发现与修复**：
  1. **白昼未点亮灯笼过暗**：因 `openingBucket` 合并时叠乘 `0x2f4a62` 靛青底色，使白昼朱红灯笼偏近黑；已改为着色器中 `vEmission > 0.86` 独立渲染宋画朱红灯衣并在暮/夜平滑过渡暖金。
  2. **飞檐角灯笼略贴近瓦角尖端**：将 `eave_corner` 挂点内收至 `0.06`、下沉 `0.075` 并调整悬杆衔接檐底，确保每盏檐灯自然垂悬于飞檐下方。
  3. **炊烟粒子略呈离散圆点**：将单囱烟羽增至 9 朵（仍在同一 `InstancedMesh` = 1 DC 内）并在 `smokeMat` 增加视角 Fresnel 柔边羽化与 S 形袅袅卷曲。
- **R2 终轮复核（`artifacts/gate/S2/shots/r2_*.png`）**：
  - 晨/午：白昼朱红灯笼、柔和水墨炊烟（`random_20261209` 无烟囱零炊烟）、微风摆动晾衣、青釉盆梅、堆叠坛罐与江南竹椅全部清晰落地，水面零河灯与零幽灵墨线。
  - 暮/夜：窗灯错峰暖金亮起，檐角/凹角/门楣灯笼暖金辉映，八角荷花河灯浮现于岛周平静水面。

---

## 5. 自动化验证命令与结果

- `npm run lint`（`tsc --noEmit`）：**通过（0 errors）**
- `npm run build`（Vite 生产构建）：**通过**
- `npm test`：**13/13 通过**
- 全套 `tsx --test`（`props.test.ts`、`batching.test.ts`、`rules.test.ts`、`invariants.test.ts`、`incremental.test.ts`、`geometryInvariants.test.ts`、`environmentSettings.test.ts`、`islands.test.ts`、`persist.test.ts`、`cameraController.test.ts`）：**66/66 通过**（含 S2 全 12 类不悬空/封顶/河灯避船/空岛归零/随手搭 10 块验证与 `aBirth.y === 3` 微风晾衣批次验证）
- 总计：**79/79 单元测试通过**

---

## 6. 结论与未决事项

- **结论**：S2「生活自生」全部交付物、视觉对照、性能门禁（`≤ 12 DC`）与单测回归**全部通过**，可进入下一张任务卡 **S3（活物与行船）**。
- **未决事项**：无阻塞项；鸟群停泊与行船摇橹等动态生命将在 S3 推进。
