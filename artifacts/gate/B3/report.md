# B3 支撑与门窗（吊脚角点柱去重与水下落地 + 柱间横枋斜撑 + 固定尺寸对齐门窗）验证报告

- **任务卡**：`B3`（来源：`docs/06-搭建模式美术风格与接缝设计.md` 第 8 节、`docs/05-搭建模式复刻优化方案.md` 第 4.4、4.5 节）
- **日期**：2026-12-07
- **修改范围**：
  - `src/skeleton/types.ts`（`Support` 扩展 `cornerVertexId`、`touchesWater`；`WallSegment` 扩展 `windowVisible`）
  - `src/skeleton/rules/supports.ts`（R14 吊脚柱改为按格子角点建模，按 `(cornerVertexId, level)` 同层去重；落水柱脚下探至水面以下 `-0.30` 并标 `touchesWater = true`）
  - `src/skeleton/rules/openings.ts`（按与楼层无关的水平墙位哈希计算 `windowVisible`（70% 开窗密度），实现同一面墙上下层开窗对齐）
  - `src/skeleton/incremental.ts`（`assemble()` 阶段对跨体块共享角点的 `stilt` 做 `(cornerVertexId, level)` 去重，保证与全量求值严格深度相等）
  - `src/skeleton/rules.test.ts`（同步更新 C11 吊脚柱角点建模断言）
  - `src/render/looks/miniature/buildMiniatureSkeleton.ts`（R14 单角点木柱截面 `0.07` + 落水涟漪环 + 柱高 1/3 与 2/3 横枋 + 柱高 > 2 层交叉斜撑；R13 廊桥拱券厚 `0.12`、桥墩下探 `-0.30`；R6–R8 固定尺寸窗 `0.26×0.34` 十字窗棂、门 `0.30×0.58` 带踏步、`< 0.6` 不开洞、`> 1.4` 等分两洞、70% 上下对齐）

---

## 1. G0 静态与测试门禁

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 静态检查 | `npm run lint` | **PASS**（0 错误） |
| 生产构建 | `npm run build` | **PASS**（341 ms） |
| 网格与逻辑单测 | `npm test` | **PASS**（10/10） |
| 骨架规则 / 增量 / 演示岛单测 | `npx tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/game/islands.test.ts` | **PASS**（23/23，含 G5 增量 20 组随机序列全等） |
| 几何不变量测试 | `npx tsx --test src/render/looks/miniature/geometryInvariants.test.ts` | **PASS**（5/5） |
| 全量不变量总览 | `npx tsx --test src/skeleton/invariants.test.ts src/render/looks/miniature/geometryInvariants.test.ts` | **10 pass / 7 fail**（B2 为 8 pass / 9 fail；`[05-7.1]` 全部 9 项基础不变量至此 **9/9 全绿**；剩余 7 项均为 `docs/06` 7.1 的 `J1`–`J3` 接缝分类项） |

### B2 → B3 支撑相关不变量变化

| 不变量 | B2 状态 | B3 实测 |
| --- | --- | --- |
| `[05-7.1] 柱不重复`（同角点同层最多一根吊脚柱，带 `cornerVertexId`） | FAIL | **PASS** |
| `[05-7.1] 柱落地`（柱脚落屋面、台基顶面或水下 `-0.30`） | FAIL | **PASS** |

---

## 2. 性能与绘制批次门禁（400 体素岛）

| 指标 | 预算上限 | B3 实测 | 判定 |
| --- | --- | --- | --- |
| 400 体素岛素模重建 P50 | ≤ 16 ms | **13.38 ms** | **PASS** |
| 素模绘制批次（Mesh 数） | ≤ 12 | **5** | **PASS** |
| 骨架增量更新 P50（442 体素） | ≤ 8 ms | **0.406 ms** | **PASS** |

---

## 3. 确定性截图采集与 S1 回归核对

- 采集命令：`python tools/art_gate/capture.py --out artifacts/gate/B3 --suite build_b0 --port 4175`
- 采集结果：45 张 1080p 截图完整生成，`errors: []`，`webgl_warnings: []`。
- 入画 `S1` 回归对比（`B0/shots/S1_regression.png` vs `B3/shots/S1_regression.png`）：
  - **SSIM = `0.999729`**，MAE = `0.2349`（未触碰入画任何文件）。
  - 注：`capture.py` 内置默认对比旧基准 `M1_S1_r4/shots/S1_plum_boat.png` 的 SSIM 为 `0.972345`。

---

## 4. 关键验收截图清单（已肉眼核图）

- 图鉴 14 构型拼图（C01–C14）：`artifacts/gate/B3/B2_gallery_sheet.png`
- 接缝 18 构型拼图（J01–J18）：`artifacts/gate/B3/B2_gallery_joints_sheet.png`
- 演示岛低视角截图：`artifacts/gate/B3/shots/B1_build_low.png`
- S1 入画回归截图：`artifacts/gate/B3/shots/S1_regression.png`

### 肉眼核图事实记录

1. **R14 吊脚角点柱与横枋**：`C11` 中 4 根木柱立于格子四角、直插水下，柱高 1/3 与 2/3 处可见双道横枋，落水柱脚处带细小水面标记环。
2. **固定尺寸十字窗与 70% 上下对齐**：`C04`、`C05`、`C10`、`C12`、`C14`、`J07`、`J08`、`J10`、`J17` 及 `B1_build_low` 中，窗户呈统一比例的十字窗棂，无拉伸变形；同一立面上下层窗位对齐，墙面留白疏密有致。
3. **廊桥与挑楼**：`C09`、`C10`、`J06` 挑楼双斜撑与石拱廊桥形态完整，无悬空或穿帮。
4. **后续排期**：至此 `docs/05` 基础几何修复三张卡（B1 屋面、B2 台基、B3 支撑门窗）全部完成，下一张卡按 `docs/06` 第 8 节进入 **J1（屋面类型 P 组与屋面边缘 T 组）**。
