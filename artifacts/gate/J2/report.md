# J2 墙面水平缝（W1–W8：W2 闭合腰檐 + W3 悬挑木枋 + W4/W8 勒脚 + W6/W7 线脚）验证报告

- **任务卡**：`J2`（来源：`docs/06-搭建模式美术风格与接缝设计.md` 第 4.4、8 节）
- **日期**：2026-12-07
- **修改范围**：
  - `src/skeleton/types.ts`（新增 `WallWClass` W1–W8，扩展 `WallSegment.wTop`、`WallSegment.wBottom`）
  - `src/skeleton/rules/walls.ts`（为每段外墙段按 `06` 4.4 规则分类 `wBottom` 与 `wTop`：W1 同色齐平连续、W2 异色齐平腰檐、W3 悬挑木枋、W4 台基勒脚、W5 邻格低屋面交界不重复、W6 檐下枋线、W8 一层临水加高勒脚）
  - `src/skeleton/rules/roofs.ts`（P4 露台外墙顶缝改标 `W7` 压顶线）
  - `src/render/looks/miniature/buildMiniatureSkeleton.ts`（对 `exterior` 与 `gable` 外露墙面渲染 W2 深 `0.16` 闭合短腰檐、W3 高 `0.07`/外凸 `0.02` 栗色悬挑木枋、W4 高 `0.09` 台基勒脚、W8 高 `0.14` 临水加高勒脚与底部水线加深条、W6 檐下木枋线；移除旧台基重复勒脚防重叠）

---

## 1. G0 静态与测试门禁

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 静态检查 | `npm run lint` | **PASS**（0 错误） |
| 生产构建 | `npm run build` | **PASS**（341 ms） |
| 网格与逻辑单测 | `npm test` | **PASS**（10/10） |
| 骨架规则 / 增量 / 演示岛单测 | `npx tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/game/islands.test.ts` | **PASS**（23/23，含 G5 增量 20 组随机序列全等） |
| 几何不变量测试 | `npx tsx --test src/render/looks/miniature/geometryInvariants.test.ts` | **PASS**（5/5） |
| 全量不变量总览 | `npx tsx --test src/skeleton/invariants.test.ts src/render/looks/miniature/geometryInvariants.test.ts` | **15 pass / 2 fail**（J1 为 13 pass / 4 fail；J2 负责的全部 2 项 `[06-7.1]` 不变量已全部由 FAIL 转为 PASS；剩余 2 项均为 J3 的 V 组转角项） |

### J1 → J2 接缝不变量变化

| 不变量 | J1 状态 | J2 实测 |
| --- | --- | --- |
| `[06-7.1] 墙缝完备`（全 42 组每段外墙顶/底各落入 W1–W8 之一） | FAIL | **PASS** |
| `[06-7.1] 腰檐闭合`（J05 异色齐平叠层生成闭合 W2 腰檐） | FAIL | **PASS** |

---

## 2. 性能与绘制批次门禁（400 体素岛）

| 指标 | 预算上限 | J2 实测 | 判定 |
| --- | --- | --- | --- |
| 400 体素岛素模重建 P50 | ≤ 16 ms | **13.95 ms** | **PASS** |
| 素模绘制批次（Mesh 数） | ≤ 12 | **6** | **PASS** |
| 骨架增量更新 P50（442 体素） | ≤ 8 ms | **0.391 ms** | **PASS** |

---

## 3. 确定性截图采集与 S1 回归核对

- 采集命令：`python tools/art_gate/capture.py --out artifacts/gate/J2 --suite build_b0 --port 4175`
- 采集结果：45 张 1080p 截图完整生成，`errors: []`，`webgl_warnings: []`。
- 入画 `S1` 回归对比（`B0/shots/S1_regression.png` vs `J2/shots/S1_regression.png`）：
  - **SSIM = `0.999735`**，MAE = `0.2323`（未触碰入画任何文件）。
  - 注：`capture.py` 内置默认对比旧基准 `M1_S1_r4/shots/S1_plum_boat.png` 的 SSIM 为 `0.972378`。

---

## 4. 关键验收截图清单（已肉眼核图）

- 接缝 18 构型拼图（J01–J18）：`artifacts/gate/J2/B2_gallery_joints_sheet.png`
- J05 异色齐平叠层闭合腰檐大图：`artifacts/gate/J2/shots/B2_gallery_J05.png`
- J06 异色叠层 + 悬挑木枋大图：`artifacts/gate/J2/shots/B2_gallery_J06.png`
- 演示岛低视角截图：`artifacts/gate/J2/shots/B1_build_low.png`
- S1 入画回归截图：`artifacts/gate/J2/shots/S1_regression.png`

### 肉眼核图事实记录

1. **首轮核图修瑕**：首轮采集时发现 `J05`/`J06` 的 `gable` 山墙侧因条件仅判断 `wall.kind === 'exterior'` 而漏绘 W2 腰檐与 W3 木枋；扩展为 `wall.kind === 'exterior' || wall.kind === 'gable'` 并收齐 `W6` 端部后重采确认，腰檐与悬挑木枋已 360° 完整闭合。
2. **J04（W1）**：同套色三层齐平外墙连续无多余横线。
3. **J05（W2）**：异套色齐平叠层之间一圈闭合黛瓦短腰檐，转角严密斜接。
4. **J06 / J14（W2 + W3）**：悬挑底缘环绕栗色木枋（高 0.07、外凸 0.02），叠层区环绕 W2 腰檐。
5. **J15（W8）**：一层临水墙根呈加高 0.14 勒脚与水线加深底边。
6. **未触及后续卡范围**：竖向转角 V 组与 V5 窄缝（J09–J12）留待下一张卡 **J3**。
