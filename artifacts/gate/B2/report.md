# B2 台基（实心合并石台 + 压顶/勒脚 + 半圆暗拱 + R2 河埠头合法性门禁）验证报告

- **任务卡**：`B2`（来源：`docs/06-搭建模式美术风格与接缝设计.md` 第 8 节、`docs/05-搭建模式复刻优化方案.md` 第 4.3 节）
- **日期**：2026-12-07
- **修改范围**：
  - `src/skeleton/rules/plinths.ts`（R2 河埠头合法性门禁：仅当前方一格为空水面且外侧再往外一格非建筑时允许生成）
  - `src/skeleton/incremental.ts`（同步 R2 前方两格开阔性判定，并将局域台基增量重算范围扩至 2 环以保持与全量求值严格深度相等）
  - `src/render/looks/miniature/buildMiniatureSkeleton.ts`（修复空心台基绕序 bug，改为严格朝 +Y 实心顶面铺地；侧面驳岸仅沿外轮廓环生成并下探至 `-0.30`；空台基外轮廓加外挑 `0.03`/厚 `0.05` 压顶石，被房屋占据格不铺地压顶而沿墙根加勒脚；每隔 3 段非河埠头临水侧面水线处加半圆暗拱；R2 河埠头 4 级石阶宽 `60%` 居中并逐级下探至水面以下 `-0.10`）
  - `src/render/looks/miniature/geometryInvariants.test.ts`（强化 `[05-7.1] 台基实心` 断言，校验铺地三角形几何绕序法线严格朝 `+Y`，防止 GPU 背面剔除空心槽复发）

---

## 1. G0 静态与测试门禁

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 静态检查 | `npm run lint` | **PASS**（0 错误） |
| 生产构建 | `npm run build` | **PASS**（371 ms） |
| 网格与逻辑单测 | `npm test` | **PASS**（10/10） |
| 骨架规则 / 增量 / 演示岛单测 | `npx tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/game/islands.test.ts` | **PASS**（23/23，含 G5 增量 20 组随机序列深度相等） |
| 几何不变量测试 | `npx tsx --test src/render/looks/miniature/geometryInvariants.test.ts` | **PASS**（5/5） |
| 全量不变量总览 | `npx tsx --test src/skeleton/invariants.test.ts src/render/looks/miniature/geometryInvariants.test.ts` | **8 pass / 9 fail**（B1 为 7 pass / 10 fail；B2 负责的 `[05-7.1] 石阶有效` 已由 FAIL 转为 PASS，`[05-7.1] 台基实心` 已升级绕序校验并 PASS） |

---

## 2. 性能与绘制批次门禁（400 体素岛）

| 指标 | 预算上限 | B2 实测 | 判定 |
| --- | --- | --- | --- |
| 400 体素岛素模重建 P50 | ≤ 16 ms | **15.10 ms** | **PASS** |
| 素模绘制批次（Mesh 数） | ≤ 12 | **5** | **PASS** |
| 骨架增量更新 P50（442 体素） | ≤ 8 ms | **0.288 ms** | **PASS** |

---

## 3. 确定性截图采集与 S1 回归核对

- 采集命令：`python tools/art_gate/capture.py --out artifacts/gate/B2 --suite build_b0 --port 4175`
- 采集结果：45 张 1080p 截图完整生成，`errors: []`，`webgl_warnings: []`。
- 入画 `S1` 回归对比（`B0/shots/S1_regression.png` vs `B2/shots/S1_regression.png`）：
  - **SSIM = `0.999739`**，MAE = `0.2287`（未触碰入画任何文件）。
  - 注：`capture.py` 内置默认对比旧基准 `M1_S1_r4/shots/S1_plum_boat.png` 的 SSIM 为 `0.972391`。

---

## 4. 关键验收截图清单（已肉眼核图）

- 图鉴 14 构型拼图（C01–C14）：`artifacts/gate/B2/B2_gallery_sheet.png`
- 接缝 18 构型拼图（J01–J18）：`artifacts/gate/B2/B2_gallery_joints_sheet.png`
- 演示岛低视角截图：`artifacts/gate/B2/shots/B1_build_low.png`
- S1 入画回归截图：`artifacts/gate/B2/shots/S1_regression.png`

### 肉眼核图事实记录

1. **红线 Z4（空心台基）彻底消除**：`C01`、`C02`、`C14`、`J16` 及 `B1_build_low` 中所有空台基均呈现整块实心青石台顶面，相连台基内部隔板已完全移除，外轮廓带压顶石。
2. **水线半圆暗拱**：`C06`、`C07`、`C14` 及 `B1_build_low` 临水台基驳岸水线处可见间隔出现的深色半圆暗拱。
3. **R2 河埠头合法性与入水台阶**：`C01`、`C02`、`C14` 与 `B1_build_low` 河埠头居中宽 60% 且逐级入水；`C10` 廊桥洞内与 `C13` 封闭水池内无非法撞墙石阶。
4. **未触及后续卡范围**：`C11`/`J18` 吊脚柱角点去重与开洞（B3）及 `J1`–`J3` 接缝留待后续任务卡。
