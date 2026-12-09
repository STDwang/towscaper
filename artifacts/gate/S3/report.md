# S3 任务卡验收报告：生灵（麻雀、白鹭、晒太阳屋顶猫、慢漂乌篷船、撑伞行人）

生成时间：2026-12-09
对应规范：`docs/prompts/氛围与烟火气升级-总控提示词.md`（S3）、`docs/07-氛围与烟火气提案.md`
对照概念图：`AI_C11_landing.png`、`AI_C12_roofs.png`、`AI_C14_bridge.png`

---

## 1. 交付架构与零增量合批策略

为严守搭建模式 **`Draw Calls ≤ 12`** 硬门禁，S3 将全部 5 类生灵统一合批至**单一 `InstancedMesh`（`living-world-instanced`，总容量 13 实例，直接替换原 `sparrow-flock-instanced`，全帧净增 0 Draw Calls）**：

- **纯逻辑求解层**：`src/skeleton/wildlife.ts`（零 `three` 依赖，100% 确定性哈希驱动，严禁 `Math.random()`）
  - 导出 `WILDLIFE_CAPS`、`WILDLIFE_SPECS`、`evaluateWildlifePlan()`、`sampleBoatRoute()`、`sampleWalkerPath()`。
- **合批渲染与顶点动画层**：`src/render/dressing/livingWorld.ts`（`createInstancedLivingWorld`）
  - 合并 5 种宋代工笔矿物设色低模模板，通过逐顶点 `aSpecies` / `aPart` / `aPivot` 与逐实例 `aInstanceSpecies` / `aAnim` / `aTint` 在单次绘制中完成多物种分流与骨骼级关节动画（停歇收翼 / 起飞展翼 / 飞鹭收腿 / 屋顶猫呼吸与摇尾 / 船尾摇橹 / 行人步履与油纸伞微倾），并内置宋画微墨边与四时辰光照融合。
- **运行时交互层**：`src/render/engine.ts`
  - 建拆块时 `disturbSparrowsNearEdit()` 同时惊起邻近麻雀（半径 `2.8`）与白鹭（半径 `3.4`），空中盘旋数秒后自动寻位回落停歇；
  - 慢漂乌篷船每 ~2.2s 于船尾触发一次 `silkWater.impact` 细水痕涟漪（0 额外 Draw Call）。

---

## 2. S3 生灵规则与数量封顶规范表（`WILDLIFE_CAPS` / `WILDLIFE_SPECS`）

| 物种 | 标识 | 触发与停泊/路径条件 | 动态交互与动画 | 数量上限 | 最小净空 / 避让 |
| :--- | :--- | :--- | :--- | :---: | :---: |
| 檐脊麻雀 | `sparrow` | 屋脊（`roof.ridge`）与斜坡屋檐（`eave`），避开屋顶猫与烟囱 | 停歇轻颤、增删块惊飞盘旋、数秒回落停歇 | **4** | `>= 0.45` |
| 栏畔白鹭 | `egret` | 临水石栏杆寻杖顶（`supportY + 0.215`）与空台基临水角位 | 素白立姿、收翼立栏、增删块展宽翼惊飞收腿高盘、数秒归巢 | **3** | `>= 0.55` |
| 晒太阳屋顶猫 | `roof_cat` | 向阳双坡/合院屋脊中段（非露台/非攒尖顶），避开烟囱 | 蜷卧正脊、微呼吸起伏 + 尾尖缓慢摇摆 | **2** | 距烟囱 `>= 0.55` |
| 慢漂乌篷船 | `drifting_boat` | 岛周 36 点闭合 Catmull-Rom 开阔水道环线（三次平滑+中点外推校核） | 缓行滑水、船身轻摇、船尾摇橹摆动 + 船尾涟漪 | **2** | 距全岛台基/停泊船 `>= 1.20` |
| 撑油纸伞行人 | `umbrella_walker` | 连通空台基临水步道/近桥青石巷（`>= 2` 格连通，避让墙体与地面小物） | 缓步往返、步履微晃、油纸伞轻倾、两端短暂停顿转身 | **2** | `>= 0.28`（严格在空台基内） |

**单批实例总数封顶**：`4 + 3 + 2 + 2 + 2 = 13`（1 个 `InstancedMesh` = **1 Draw Call**）。

---

## 3. 1080p 36 视角遥测汇总（HeadlessChromium / SwiftShader）

全量矩阵：`demo`、`random_20261206`、`random_20261209` × `dawn`、`noon`、`dusk`、`night` × `default`、`low`、`far` = **36 视角**（明细见 `artifacts/gate/S3/telemetry.json`）：

- **Draw Calls**：`10–12 DC`（**36/36 全部 ≤ 12**，超标数为 `0`）
- **Triangles**：`43,292–73,764`
- **活跃 PointLight**：`0`
- **控制台错误**：`0 Errors, 0 Warnings`（见 `artifacts/gate/S3/console_errors.txt`）

---

## 4. 视觉核验与动效交互闭环

### 首轮视觉审查发现与修复
- **缺陷**：首轮截图（`demo_dawn_low`）中停歇于石栏杆的白鹭折叠翼沿 `-Y` 垂落偏厚，侧视剪影略显笨重。
- **修复**：在 `src/render/dressing/livingWorld.ts` 顶点着色器中将双翼与 `airborne (aAnim.y)` 绑定——停歇时（`airborne = 0`）顺体侧向后贴身收拢，起飞时丝滑舒展为满幅白翼，同时略微加粗玄色细脚至 `0.013` 强化白鹭立栏剪影。

### 动效与建拆交互连续帧核验（`artifacts/gate/S3/motion/`）
1. `s3_motion_r2_t0_before.png`：开屏晨景下 2 只纤细白鹭收翼立于石栏杆顶、2 只橘白花猫蜷卧青瓦与石绿屋脊、麻雀栖脊、撑伞行人沿临水石阶缓行、慢漂乌篷船滑过前景水道。
2. `s3_motion_r2_t1_startle.png`：调用 `triggerDemoPlace()` 增筑一格后 `0.35s`，栏畔 2 只白鹭当即展宽白翼惊飞离栏、掠过屋檐升空。
3. `s3_motion_r2_t2_glide.png`：`+3.6s` 后前景乌篷船顺水道平稳前滑且零穿模，行人沿剩余空台基步道继续漫步。
4. `s3_motion_r2_t3_return.png`：`+9.0s` 后白鹭回落停歇于新屋旁石栏杆，两艘慢漂乌篷船安全绕行左侧开阔河道，空中与屋脊麻雀动静相宜。

---

## 5. 自动化测试汇总

- `npm run build`：通过
- `npm run lint`（`tsc --noEmit`）：通过（0 errors）
- `npm test`：13/13 通过
- `src/skeleton/wildlife.test.ts`（3/3 通过）：验证确定性、`WILDLIFE_CAPS` 封顶、全部停歇点/屋顶猫/行人零悬空（`|pos.y - supportY| <= 0.025`）、屋顶猫避烟囱、乌篷船 32 采样点全程离岸/离船净空不穿模、空岛归零。
- `src/render/looks/miniature/batching.test.ts`（6/6 通过）：新增 `[S3]` 校验 5 类物种统一合批于单一 `living-world-instanced`（0 额外 Draw Call）。
- 既有全量骨架/道具/相机/环境/几何不变量测试全部通过（总计 **83/83** 项通过）。

**结论：S3 验收全部通过，已就绪进入 S4。**
