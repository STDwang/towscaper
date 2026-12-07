# J3 竖向转角（V1–V8 分类 + V5 对角窄缝分离 + V2 抱角石 + V3 阴角线）验证报告

- **任务卡**：`J3`（来源：`docs/06-搭建模式美术风格与接缝设计.md` 第 4.5、8 节）
- **日期**：2026-12-07
- **修改范围**：
  - `src/skeleton/types.ts`（新增 `CornerVClass` V1–V8 与 `CornerJoint`，扩展 `Skeleton.corners`）
  - `src/skeleton/rules/corners.ts`（新建零 `three` 依赖纯函数模块，构建角点逆时针邻接格环、计算连续占用段数、分类 V1–V8 并导出 `isV5Corner`）
  - `src/skeleton/rules/walls.ts`（对 V5 角点处的外墙端点各自向本格中心后退 `0.08`，确保对角相触两栋建筑墙角水平距离 `>= 0.12 > 0.10`，彻底消除红线 Z3）
  - `src/skeleton/evaluate.ts`、`src/skeleton/incremental.ts`（接入 `evaluateCorners`，缓存 `vertexRings`，增量脏格扩至顶点邻域，保持 20 组随机序列增量与全量 100% 深度相等）
  - `src/render/looks/miniature/buildMiniatureSkeleton.ts`（渲染一层 V2 凸角抱角石与 V3 凹角竖向阴角线，0 新增绘制批次）

---

## 1. G0 静态与测试门禁（17/17 不变量清零全绿）

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 静态检查 | `npm run lint` | **PASS**（0 错误） |
| 生产构建 | `npm run build` | **PASS**（321 ms） |
| 网格与逻辑单测 | `npm test` | **PASS**（10/10） |
| 骨架规则 / 增量 / 演示岛单测 | `npx tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/game/islands.test.ts` | **PASS**（23/23，含 G5 增量 20 组随机序列全等） |
| 几何不变量测试 | `npx tsx --test src/render/looks/miniature/geometryInvariants.test.ts` | **PASS**（5/5） |
| 全量不变量总览 | `npx tsx --test src/skeleton/invariants.test.ts src/render/looks/miniature/geometryInvariants.test.ts` | **17 pass / 0 fail**（由 B0 基线 `3 pass / 13 fail` 全部清零转绿！） |

### J2 → J3 接缝不变量变化

| 不变量 | J2 状态 | J3 实测 |
| --- | --- | --- |
| `[06-7.1] 转角完备`（全 42 组每个活跃角点每层落入 V1–V8 之一） | FAIL | **PASS** |
| `[06-7.1] 无重合墙角（V5）`（J09 / J10 不同占用段墙角水平距离 >= 0.10） | FAIL | **PASS** |

---

## 2. 性能与绘制批次门禁（400 体素岛）

| 指标 | 预算上限 | J3 实测 | 判定 |
| --- | --- | --- | --- |
| 400 体素岛素模重建 P50 | ≤ 16 ms | **15.57 ms** | **PASS** |
| 素模绘制批次（Mesh 数） | ≤ 12 | **6** | **PASS** |
| 骨架增量更新 P50（442 体素） | ≤ 8 ms | **0.919 ms** | **PASS** |

---

## 3. 确定性截图采集与 S1 回归核对

- 采集命令：`python tools/art_gate/capture.py --out artifacts/gate/J3 --suite build_b0 --port 4175`
- 采集结果：45 张 1080p 截图完整生成，`errors: []`，`webgl_warnings: []`。
- 入画 `S1` 回归对比（`B0/shots/S1_regression.png` vs `J3/shots/S1_regression.png`）：
  - **SSIM = `0.999736`**，MAE = `0.2305`（未触碰入画任何文件）。
  - 注：`capture.py` 内置默认对比旧基准 `M1_S1_r4/shots/S1_plum_boat.png` 的 SSIM 为 `0.972372`。

---

## 4. 关键验收截图清单（已肉眼核图）

- 接缝 18 构型拼图（J01–J18）：`artifacts/gate/J3/B2_gallery_joints_sheet.png`
- J09 对角相触同高（V5 窄缝）：`artifacts/gate/J3/shots/B2_gallery_J09.png`
- J10 对角相触异高（V5 窄缝）：`artifacts/gate/J3/shots/B2_gallery_J10.png`
- 图鉴 14 构型拼图（C01–C14）：`artifacts/gate/J3/B2_gallery_sheet.png`
- S1 入画回归截图：`artifacts/gate/J3/shots/S1_regression.png`

### 肉眼核图事实记录

1. **V5 窄缝与抱角石**：`J09`、`J10` 对角相触两栋建筑的外墙角各自后退 0.08，无重合墙角（单测实测全部角点间距 `>= 0.10`）；一层 V2 凸角勒脚处可见抱角石。
2. **V3 凹角阴角线**：`J11` 十字屋面、`J01` 露台与 `J18` 综合体凹角处可见竖向细阴角线，建筑转折更清晰。
3. **阶段里程碑**：至此基础几何与全部五组接缝（B1–B3、J1–J3）及 17/17 自动化不变量已全部完成，下一张卡按 `docs/06` 第 8 节进入风格帧阶段 **F1（线：类别与法线缓冲、三级墨线、远近淡出、抗锯齿）**。
