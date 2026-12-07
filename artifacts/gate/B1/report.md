# B1 高度场屋面（`roofField.ts` + 6×6 细分 + 山墙/马头墙统一采样）验证报告

- **任务卡**：`B1`（来源：`docs/06-搭建模式美术风格与接缝设计.md` 第 8 节、`docs/05-搭建模式复刻优化方案.md` 第 4.2 节）
- **日期**：2026-12-07
- **修改范围**：
  - `src/skeleton/types.ts`（扩展 `RoofEdgeKind`、`RoofEdge`、`RoofCellQuad` 及 `RoofPatch` 边界与格四角字段）
  - `src/skeleton/roofField.ts`（新建零 `three` 依赖高度场纯函数模块，导出 `roofHeightAt`、`roofWorldYAt`、`distPointToSegment2D` 及 `05` 4.2 常量）
  - `src/skeleton/rules/roofs.ts`（为 `RoofPatch` 生成 `baseY`、按 `abut`/`gable`/`eave` 分类的 `edges`——含 R11 合院天井内环 `eave` 边——以及 `cellQuads`）
  - `src/render/looks/miniature/buildMiniatureSkeleton.ts`（6×6 双线性细分高度场屋面、按高度差较小对角线切分、法线朝上保证、沿 `eave` 外挑 0.22 与凸角 +0.05 起翘、0.05 檐口/山墙封边与檐底封口、山墙/马头墙按归属屋面片 7 点采样 `roofHeightAt`、彻底删除 `eaveCorners` 独立小方块占位几何）
  - `src/render/looks/miniature/geometryInvariants.test.ts`（启用真实 `roofHeightAt` / `roofWorldYAt` 墙不穿顶与屋面朝上校验，新增相邻格公共边屋面连续校验）

---

## 1. G0 静态与测试门禁

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 静态检查 | `npm run lint` | **PASS**（0 错误） |
| 生产构建 | `npm run build` | **PASS**（339 ms） |
| 网格与逻辑单测 | `npm test` | **PASS**（10/10） |
| 骨架规则 / 增量 / 演示岛单测 | `npx tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/game/islands.test.ts` | **PASS**（23/23） |
| 几何不变量测试 | `npx tsx --test src/render/looks/miniature/geometryInvariants.test.ts` | **PASS**（5/5） |
| 全量不变量总览 | `npx tsx --test src/skeleton/invariants.test.ts src/render/looks/miniature/geometryInvariants.test.ts` | **7 pass / 10 fail**（B0 为 3 pass / 13 fail；B1 负责的全部 5 项屋面不变量均已由 FAIL 转为 PASS） |

### B0 → B1 屋面相关不变量状态变化

| 不变量 | B0 基线 | B1 实测 |
| --- | --- | --- |
| 高度场屋面函数 `roofField.ts` 存在且导出 `roofHeightAt` | FAIL | **PASS** |
| 屋面水密与无退化三角形（面积 ≥ 1e-6、无重复面） | PASS | **PASS** |
| 无占位几何（`eaveCorners` 不生成独立小方块） | FAIL | **PASS** |
| 屋面朝上（`n.y > 0.2`）与墙不穿顶（山墙 ≤ 屋面、马头墙 ≤ 屋面 +0.19） | FAIL | **PASS**（覆盖 32 图鉴 + 10 随机岛全 42 组） |
| 屋面连续（相邻格公共边 7 点双线性采样高度差 ≤ 1e-6） | （新增） | **PASS** |

---

## 2. 性能与绘制批次门禁（400 体素岛）

实测构造 400 体素（200 格 × 2 层、66 片屋面）在 6×6 细分下的素模全量重建：

| 指标 | 预算上限 | B1 实测 | 判定 |
| --- | --- | --- | --- |
| 400 体素岛素模重建 P50 | ≤ 16 ms | **14.14 ms** | **PASS** |
| 素模绘制批次（Mesh 数） | ≤ 12 | **5** | **PASS** |
| 骨架增量更新 P50（442 体素） | ≤ 8 ms | **0.417 ms** | **PASS** |

---

## 3. 确定性截图采集与 S1 回归核对

- 采集命令：`python tools/art_gate/capture.py --out artifacts/gate/B1 --suite build_b0 --port 4175`
- 采集结果：45 张 1080p 截图完整生成，`errors: []`，`webgl_warnings: []`。
- 入画 `S1` 回归对比（`B0/shots/S1_regression.png` vs `B1/shots/S1_regression.png`）：
  - **SSIM = `0.999727`**，MAE = `0.2340`（未触碰入画任何文件）。
  - 注：`capture.py` 内置默认对比的旧基准 `M1_S1_r4/shots/S1_plum_boat.png` 的 SSIM 为 `0.972325`（与 B0 的 `0.972332` 持平）。

---

## 4. 关键验收截图清单（已肉眼核图）

- 图鉴 14 构型拼图（C01–C14）：`artifacts/gate/B1/B2_gallery_sheet.png`
- 接缝 18 构型拼图（J01–J18）：`artifacts/gate/B1/B2_gallery_joints_sheet.png`
- 演示岛低视角截图：`artifacts/gate/B1/shots/B1_build_low.png`
- 演示岛鸟瞰截图：`artifacts/gate/B1/shots/B1_build_overview.png`
- S1 入画回归截图：`artifacts/gate/B1/shots/S1_regression.png`

### 肉眼核图事实记录

1. **S1（山墙尖刺穿屋面）**：`C04`、`C05`、`C06`、`C08`、`C09`、`J01`、`J03`、`J06`、`J08`、`J12`、`J16` 及 `B1_build_low` 中，B0 基线存在的白色山墙尖刺全部消失，山墙顶边贴合高度场屋面下缘。
2. **S2（屋面拐弯处塌陷交叉）**：`C06`（L 形）、`C07`（合院内坡天井）、`C13`、`J11`（十字屋面）、`J17`、`J18` 屋面连续平滑，无塌陷或交叉破面。
3. **S3（檐角黑方块占位）**：全部 32 个图鉴构型及演示岛的独立黑方块已彻底移除，改为沿 `eave` 边外挑 0.22 并外凸角抬高 0.05 的连续出檐起翘。
4. **首轮核图修瑕**：首轮采集时在 `C03`、`C07`、`C09`、`C11`、`C12`、`J10` 的檐角及 `B1_build_low` 山墙边发现与主墙顶面共面引起的极小白色露底；通过将屋面基面抬高 `+0.012` 盖压墙顶、山墙采样下压 `-0.012` 后重采核图，白角露底已全部消除。
5. **非 B1 范围内的已知待后续卡项**：`C01`/`C02`/`C14` 空台基槽（B2）、`C10`/`C13` 河埠头前方合法性（B2）、`C11`/`J18` 吊脚柱去重与落地（B3）、以及 `J1`–`J3`/`F1`–`F3` 接缝与风格化着装，均按 `docs/06` 第 8 节留待对应任务卡处理。
