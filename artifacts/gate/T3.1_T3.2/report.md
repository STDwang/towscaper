# M3-T3.1 & T3.2 验收报告：实景外观全构型覆盖 + 三色板做旧材质 + 玩家建筑 ID 标记

- **日期**：2026-12-07
- **修改范围**：
  - `src/render/looks/cine/cineMaterials.ts`
  - `src/render/looks/cine/buildCineSkeleton.ts`
  - `artifacts/gate/T3.1_T3.2/verify.ts`、`artifacts/gate/T3.1_T3.2/report.md`

---

## 1. 核心改动摘要

### T3.1 全构型实景覆盖（`src/render/looks/cine/buildCineSkeleton.ts`）
- **墙段（`WallSegment`）**：
  - `exterior`：4 段垂直细分写入三层做旧顶点色（`R=touchesGround` 墙根潮湿、`G=underEave` 檐下雨痕、`B=seedNorm` 确定性墙段种子）+ 内背墙防穿帮 + 端头老木立柱。
  - `party`（含 `horseHeadTop`）：三叠阶梯封火马头墙（高度 `0.66 / 1.08 / 1.44 × RIDGE_HEIGHT`，清晰高出屋脊）+ 每级小青瓦压帽。
  - `gable`：墙顶补全带厚度的三角形山花封顶（外三角 + 内三角 + 两侧斜顶厚度面），延续檐下雨痕顶点色。
  - 全部 6 种 `opening`：
    - `none`：无开洞；
    - `window`：暗窗底（绝不发光）+ 立体木窗框 + 雕花三竖两横旧木窗棂；
    - `door`：暗门洞 + 立体门框 + 双开老木门板 + 青石门槛；
    - `shopfront`：宽门洞 + 4 扇竖向木排门板 + 铺面小青瓦挑檐；
    - `backdoor`：暗门洞 + 门框门板 + 门外 2 级探出青石小石阶；
    - `balcony`：落地长窗 + 外挑木底板 + 底部双斜托撑 + 坐凳与外倾扶手栏杆美人靠。
- **屋面（`RoofPatch`）**：
  - 全部屋面补全檐口下缘厚封边（`eaveThick = 0.048`）与 `eaveCorners` 翼角起翘飞檐瓦饰。
  - `gable`：双坡真实 3D 举折弧面瓦垄 + 檐口勾头瓦当 + 青瓦正脊 + 两端微翘吻兽。
  - `lean_to`：单坡真实 3D 瓦垄 + 贴墙泛水收口脊条。
  - `courtyard`：四水归堂内外双坡（`ridgeRing` 0.62 缩放 → `liftedOutline` 外坡 + `ridgeRing` → `innerRing` 0.34 缩放内坡，内外均生成真实 3D 瓦垄 + 天井内檐封边）。
  - `spire`：亭/阁攒尖顶 3D 瓦垄 + 斜戗脊 + 攒尖宝顶（叠座 + 尖刹）。
- **支撑（`Support`）**：
  - `corbel`：双侧对称老木牛腿斜撑 + 底部托梁；
  - `stilt`：四角 4 根垂落老木吊脚柱（落水直插水下 `-0.26` 防浮空）+ 中段双侧横拉枋；
  - `arch_bridge` / `street_arch`：桥底平托青石板 + 两侧厚实青石桥墩 + 8 段精细半圆发券石拱（跨水拱桥另加两侧青石护沿）。
- **特征物（`Feature`）**：
  - `dock`：3 级探入水中青石台阶 + 两侧青石矮护墩（`plinth.waterEdges.hasDock` 主渲染 + `features` 兜底不重复）；
  - `pavilion`：R15 临水开敞亭自动将外墙切换为四面通透老木亭柱 + 额枋挂落 + 坐槛栏杆，并补四角青石柱础；
  - `tower`：R16 多层阁楼逐层四面出挑真实 3D 瓦垄腰檐 + 檐下木挑枋；
  - `pond`：R17 冬末残荷水池（青石池沿框 + 3 片低饱和暗青褐枯荷浮叶 + 4 根弯折残荷细梗，无盛开荷花）；
  - `courtyard_yard`：R18 天井青石方砖铺地 + 四周压边石条。

### T3.2 三色板做旧材质映射 + 玩家建筑 ID 标记
- **`src/render/looks/cine/cineMaterials.ts`**：
  - 保留并抽提四尺度 Triplanar 做旧粉墙 Shader（大尺度潮湿/檐下雨痕 + 墙根潮湿/贴水青苔 + 剥落露砖/裂纹网络 + 高频细沙砾 + `dFdx/dFdy` 微法线凹凸），通过统一 `customProgramCacheKey` 零重复编译复用。
  - 提供严格压在白昼青灰烟雨锁定色板内的三色板变体（无高饱和、无纯白、无发光）：
    - `ink`（白墙黛瓦）：粉墙 `#C9D3D0` / 旧木 `#6D6056`
    - `wood`（暖木朱廊）：粉墙 `#CCCBC2` / 旧木 `#6B534B`
    - `slate`（青砖灰瓦）：粉墙 `#B5C3C4` / 旧木 `#585A56`
  - 新增 `witheredLotus`（`#3B4742` 暗青褐湿枯残荷）材质，全部材质共享 `wetnessUniform` 与 `setWetness()`。
- **ID Buffer 标记**：
  - `buildCineLook` 按 `(massId, material)` 合批挂载 Mesh，所有玩家建筑 Mesh 均挂载 `mesh.userData.idCategory = 'player_building'` 与精确的 `mesh.userData.massId`（体块归属为数字 `mass.id`，公共台基/水池/天井院为 `null`）。

---

## 2. 470 格新演示岛实测结果（`seed = 202605`）

通过 `npx tsx artifacts/gate/T3.1_T3.2/verify.ts` 实测：

| 指标 | 实测值 |
|---|---:|
| 网格规模 | 470 格（6 环不规则四边形） |
| 体素总数 / 合并体块数 | 45 体素 / 5 个 Mass（`ink`: 2, `wood`: 2, `slate`: 1） |
| `buildCineLook` 耗时 | 35.03 ms |
| 产出 Mesh 数量（Draw Calls） | 25 |
| 三角面总数 / 顶点数 | 23,648 tris / 70,944 verts |
| 真实 3D 瓦垄数（`tileRibCount`） | 585 |
| 三色板粉墙 / 旧木材质精准命中 | `ink`: 2/2, `wood`: 2/2, `slate`: 1/1（100%） |
| 非法顶点（NaN/Inf）数 | 0 |
| 缺失 `idCategory`/`massId` 的 Mesh 数 | 0（25/25 完整挂载） |

---

## 3. 全部 14 标准构型（C01–C14）覆盖验证清单

| 编号 | 构型与覆盖规则 | Mesh 数 | 三角面数 | 3D 瓦垄数 | 校验状态 |
|---|---|---:|---:|---:|---|
| C01 | 单格台基（R1） | 1 | 118 | 0 | PASS |
| C02 | 一排 5 格台基临水（R1、R2 河埠头） | 1 | 238 | 0 | PASS |
| C03 | 台基上单格单层（R15 临水开敞亭 + 攒尖顶） | 4 | 1,938 | 56 | PASS |
| C04 | 一排 4 格同色单层（R3/R4/R9 双坡瓦垄/R10 山墙） | 6 | 3,878 | 116 | PASS |
| C05 | 一排 4 格两两异色（R5 分户墙 + 三叠马头墙） | 10 | 4,776 | 152 | PASS |
| C06 | L 形 5 格同色（R9 连续轮廓 + 起翘檐角） | 6 | 4,170 | 136 | PASS |
| C07 | 3×3 同色（R11 四面内坡天井） | 6 | 6,162 | 192 | PASS |
| C08 | 2 层长屋上层缩进（R9 单坡披檐 `lean_to`） | 6 | 5,594 | 180 | PASS |
| C09 | 二层向水面挑出一格（R12 挑楼斜撑 `corbel`） | 6 | 3,008 | 76 | PASS |
| C10 | 两栋隔水/隔街二层相连（R13 `arch_bridge` + `street_arch`） | 11 | 9,062 | 192 | PASS |
| C11 | 悬空孤立体素（R14 吊脚柱 `stilt`） | 4 | 1,654 | 56 | PASS |
| C12 | 单格 4 层（R16 多层阁楼挑檐 `tower` + `spire`） | 6 | 7,450 | 224 | PASS |
| C13 | 四面围合一格水 + 天井院（R17 冬末残荷 `pond` + R18 `courtyard_yard`） | 14 | 8,730 | 224 | PASS |
| C14 | 沿河街屋 6 格 2 层（R6/R7/R8 全部 6 种开洞 + R19 烟囱） | 6 | 7,518 | 156 | PASS |

---

## 4. 命令验收结果

| 命令 | 结果 | 说明 |
|---|---|---|
| `npx tsx artifacts/gate/T3.1_T3.2/verify.ts` | PASS | 470 格演示岛 + C01–C14 全部通过，0 非法顶点，0 缺失 ID 标记 |
| `npm test` | PASS | 10/10 通过 |
| `npx tsx --test src/skeleton/rules.test.ts src/game/islands.test.ts` | PASS | 19/19 通过 |
| `npm run build` | PASS | Vite 生产构建 341ms 通过 |
| `npm run lint`（`tsc --noEmit`） | 本任务卡文件 0 错误；`src/render/engine.ts` 有外部并行改动报错 | `cineMaterials.ts`、`buildCineSkeleton.ts`、`verify.ts` 均 0 TS 错误；报错均位于严禁修改的 `src/render/engine.ts`（正在被其他任务卡修改） |
