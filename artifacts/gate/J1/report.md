# J1 屋面类型与屋面边缘（P1–P8 / T1–T8：露台、披檐、泛水、马头墙跌落、悬山出挑）验证报告

- **任务卡**：`J1`（来源：`docs/06-搭建模式美术风格与接缝设计.md` 第 4.2、4.3、8 节）
- **日期**：2026-12-07
- **修改范围**：
  - `src/skeleton/types.ts`（新增 `RoofPClass` P1–P8、`RoofTClass` T1–T8，扩展 `RoofPatch.pClass` / `isOverhangingGable` 与 `RoofEdge.tClass` / `abutPalette`）
  - `src/skeleton/roofField.ts`（P4 露台返回平顶高度 `0`）
  - `src/skeleton/rules/roofs.ts`（严格按 `06` 4.2/4.3 优先级实现全部 P1–P8 屋面类型与 T1–T8 边缘分类，P4 露台不标山墙并输出 `terraceDoorWallKeys` 供高墙开门）
  - `src/skeleton/rules/openings.ts`、`src/skeleton/evaluate.ts`、`src/skeleton/incremental.ts`（接入 `terraceDoorWallKeys`，保证 P4 露台靠墙高墙至少开一扇 `door` 且增量与全量求值严格深度相等）
  - `src/render/looks/miniature/buildMiniatureSkeleton.ts`（P4 露台平顶铺地 + T7 高 `0.22` 双横木栏杆/角点立柱 + T8 踢脚线 + 小盆栽；T2 短出檐 `0.14` vs T1 `0.22`；T3/T5 高 `0.03` 泛水线脚；T6 悬山出挑 `0.10` 搏风板；T4 马头墙两端阶梯跌落）

---

## 1. G0 静态与测试门禁

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 静态检查 | `npm run lint` | **PASS**（0 错误） |
| 生产构建 | `npm run build` | **PASS**（381 ms） |
| 网格与逻辑单测 | `npm test` | **PASS**（10/10） |
| 骨架规则 / 增量 / 演示岛单测 | `npx tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/game/islands.test.ts` | **PASS**（23/23，含 G5 增量 20 组随机序列全等） |
| 几何不变量测试 | `npx tsx --test src/render/looks/miniature/geometryInvariants.test.ts` | **PASS**（5/5） |
| 全量不变量总览 | `npx tsx --test src/skeleton/invariants.test.ts src/render/looks/miniature/geometryInvariants.test.ts` | **13 pass / 4 fail**（B3 为 10 pass / 7 fail；J1 负责的全部 3 项 `[06-7.1]` 不变量已全部由 FAIL 转为 PASS） |

### B3 → J1 接缝不变量变化

| 不变量 | B3 状态 | J1 实测 |
| --- | --- | --- |
| `[06-7.1] 屋面类型完备`（全 42 组每片屋面落入 P1–P8 之一） | FAIL | **PASS** |
| `[06-7.1] 屋面边缘完备`（全 42 组每条屋面边界边落入 T1–T8 之一） | FAIL | **PASS** |
| `[06-7.1] 露台可达`（J01 凹位露台识别为 P4 且至少有一扇门开向它） | FAIL | **PASS** |

---

## 2. 性能与绘制批次门禁（400 体素岛）

| 指标 | 预算上限 | J1 实测 | 判定 |
| --- | --- | --- | --- |
| 400 体素岛素模重建 P50 | ≤ 16 ms | **13.50 ms** | **PASS** |
| 素模绘制批次（Mesh 数） | ≤ 12 | **5** | **PASS** |
| 骨架增量更新 P50（442 体素） | ≤ 8 ms | **0.525 ms** | **PASS** |

---

## 3. 确定性截图采集与 S1 回归核对

- 采集命令：`python tools/art_gate/capture.py --out artifacts/gate/J1 --suite build_b0 --port 4175`
- 采集结果：45 张 1080p 截图完整生成，`errors: []`，`webgl_warnings: []`。
- 入画 `S1` 回归对比（`B0/shots/S1_regression.png` vs `J1/shots/S1_regression.png`）：
  - **SSIM = `0.999729`**，MAE = `0.2329`（未触碰入画任何文件）。
  - 注：`capture.py` 内置默认对比旧基准 `M1_S1_r4/shots/S1_plum_boat.png` 的 SSIM 为 `0.972406`。

---

## 4. 关键验收截图清单（已肉眼核图）

- 接缝 18 构型拼图（J01–J18）：`artifacts/gate/J1/B2_gallery_joints_sheet.png`
- J01 凹位露台单张大图：`artifacts/gate/J1/shots/B2_gallery_J01.png`
- 图鉴 14 构型拼图（C01–C14）：`artifacts/gate/J1/B2_gallery_sheet.png`
- 演示岛低视角截图：`artifacts/gate/J1/shots/B1_build_low.png`
- S1 入画回归截图：`artifacts/gate/J1/shots/S1_regression.png`

### 肉眼核图事实记录

1. **J01 / J16（P4 露台 + T7 木栏杆 + T8 踢脚线与高墙开门）**：凹位一层已转为平顶石板露台，敞开边装高 0.22 双横木栏杆及角点立柱，靠墙高墙上开有一扇木门，露台中央带小盆栽。
2. **J02 / J03 / J08 / J13（P5 披檐 + T2 短檐 + T3/T5 泛水）**：披檐与高墙交接处可见紧贴屋面坡线的泛水线脚；J03 阶梯楼上层在邻格下层屋面侧自动缩短出檐至 0.14。
3. **J07（T4 马头墙跌落）**：分户马头墙两端呈阶梯跌落。
4. **未触及后续卡范围**：墙面水平缝 W 组（J04–J06、J14–J15，含 W2 腰檐）留待 **J2**，竖向转角 V 组与 V5 窄缝（J09–J12）留待 **J3**。
