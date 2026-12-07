# F1 风格帧之一：线（1.5× 类别/法线/深度缓冲 + 三级界画墨线 + 远近淡出 + 抗锯齿）验证报告

- **任务卡**：`F1`（来源：`docs/06-搭建模式美术风格与接缝设计.md` 第 3.2、7.2、8 节）
- **日期**：2026-12-07
- **修改范围**：
  - `src/render/looks/miniature/inkLinePass.ts`（新建搭建模式专属三级墨线后处理通道：1.5× 离屏 G-Buffer 编码视图空间法线 + 物体类别 ID + 硬件深度，仅渲染建筑 `worldGroup` 不描水面与背景；合成浓墨 `#23282B` 1.6px 轮廓线、1.0px 70% 结构线与 ±15% 缓慢行笔浓淡起伏，结构线在相机距离 `20..36` 之间平滑淡出）
  - `src/render/looks/miniature/buildMiniatureSkeleton.ts`（为素模 8 类 Mesh 写入 `userData.inkCategoryId`；对屋面瓦垄与台基石板/条石缝注入屏幕空间导数 `fwidth` 抗锯齿的第三级细节线，宽 ~0.8px、不透明度 45%，在相机距离 `14..23` 之间最先淡出）
  - `src/render/engine.ts`（仅在搭建模式 `EffectComposer` 挂载 `InkLinePass`，每帧同步相机距离至 `miniatureDetailUniforms` 与 `inkLinePass`；调整 `far` 远景采样机位至距离 ~36.7；入画模式 `tour` 管线零改动）
  - `tools/art_gate/capture.py`（在 `build_b0` 套件中同步采集 `F1_default.png`、`F2_low.png`、`F3_far.png` 三张风格帧）

---

## 1. G0 静态与测试门禁

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 静态检查 | `npm run lint` | **PASS**（0 错误） |
| 生产构建 | `npm run build` | **PASS**（318 ms） |
| 网格与逻辑单测 | `npm test` | **PASS**（10/10） |
| 骨架规则 / 增量 / 演示岛 + 全套 17 项不变量 | `npx tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/game/islands.test.ts src/skeleton/invariants.test.ts src/render/looks/miniature/geometryInvariants.test.ts` | **PASS**（40/40，含 **17/17 不变量全绿**） |

---

## 2. 确定性截图采集与 S1 回归核对

- 采集命令：`python tools/art_gate/capture.py --out artifacts/gate/F1 --suite build_b0 --port 4175`
- 采集结果：48 张 1080p 截图（含 `F1_default.png`、`F2_low.png`、`F3_far.png`）完整生成，`errors: []`，`webgl_warnings: []`。
- 入画 `S1` 回归对比（`B0/shots/S1_regression.png` vs `F1/shots/S1_regression.png`）：
  - **SSIM = `0.999729`**，MAE = `0.2355`（确认搭建模式墨线完全未渗入入画模式）。
  - 注：`capture.py` 内置默认对比旧基准 `M1_S1_r4/shots/S1_plum_boat.png` 的 SSIM 为 `0.972385`。

---

## 3. 关键验收截图清单（已肉眼核图）

- 风格帧 F1（默认机位）：`artifacts/gate/F1/shots/F1_default.png`
- 风格帧 F2（22° 低视角）：`artifacts/gate/F1/shots/F2_low.png`
- 风格帧 F3（远景淡出验证）：`artifacts/gate/F1/shots/F3_far.png`
- 接缝 18 构型拼图（加墨线后）：`artifacts/gate/F1/B2_gallery_joints_sheet.png`
- 图鉴 14 构型拼图（加墨线后）：`artifacts/gate/F1/B2_gallery_sheet.png`
- S1 入画回归截图：`artifacts/gate/F1/shots/S1_regression.png`

### 肉眼核图事实记录（对照红线 Z5）

1. **轮廓线（1.6px）与结构线（1.0px）**：`F1_default.png` 与 `F2_low.png` 中建筑外轮廓、屋面与墙体交界、窗框与墙面交界、墙角与台基阶梯转折均为连贯平滑的浓墨细线，无明显锯齿、断线或脏黑块；水面与倒影未出现误描边。
2. **细节线（`fwidth` 抗锯齿）**：`F1_default.png` 与 `F2_low.png` 中屋面顺坡瓦垄、台基顶面错缝石板与侧面条石缝线条均匀细腻，无摩尔纹。
3. **远近淡出梯度**：对比 `F2_low.png` → `F1_default.png` → `F3_far.png`，拉远至远景时瓦垄与石缝细节线已完全淡出，结构线随之淡化，远景仅保留清晰轮廓线与大色块。
4. **后续排期**：下一张卡按 `docs/06` 第 8 节进入 **F2（风格帧之二：色、地、水、影、金——绢底、矿物颜料晕染、淡墨/花青渲染影、泥金宝顶点睛、水面淡染留白与岸线，交用户确认整体风格）**。
