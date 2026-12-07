# F2 风格帧之二：色、地、水、影、金（宋代青绿界画册页完整风格）验证报告

- **任务卡**：`F2`（来源：`docs/06-搭建模式美术风格与接缝设计.md` 第 3.3–3.7、7.2、8 节）
- **日期**：2026-12-07
- **说明**：按 `docs/06` 第 8 节，**F2 为风格确认里程碑，需用户审看 `F1_default.png`、`F2_low.png`、`F3_far.png` 三张风格帧并确认风格后再进入 F3（12 套色板与界面样式）**。
- **修改范围**：
  - `src/render/looks/miniature/silkWater.ts`（新建搭建模式专属宋画淡染水面：岛周淡染石绿 `#6E9C93` 经双层有机水渍柔边褪回透明、叠画马远《水图》鱼鳞网状墨水纹近密远疏、透出约 22% 淡色建筑倒影）
  - `src/render/looks/miniature/inkLinePass.ts`（新增固定屏幕经纬绢纹 `#D8CBAA`、四周约 8% 纯绢底留白边、物体靠近墨线 2–3px 的 6% 边缘积色；支持 `inkSkipGBuffer` 过滤水岸留白辅助面片）
  - `src/render/looks/miniature/buildMiniatureSkeleton.ts`（将素模 8 类材质升级为非写实工笔矿物颜料着色器：关闭物理光照/高光/投影，改两档花青背光、屋面屋脊→檐口晕染、墙面檐下花青色带与墙根微深、台基水线加深、±3% 颜料颗粒、五类表面 `fwidth` 抗锯齿细节线；新增 `gold` 泥金 `#C9A24B` 宝顶微光泽点睛与台基岸线留白/外侧深水带）
  - `src/render/engine.ts`（搭建模式切换纯绢底 `#D8CBAA`、`NoToneMapping` 原值输出、隐藏天空球/距离雾/雨丝/旧写实水面并启用 `SilkWaterSystem`；切换 `tour` 入画模式时完整恢复原实景管线）

---

## 1. G0 静态与测试门禁

| 检查项 | 命令 | 结果 |
| --- | --- | --- |
| TypeScript 静态检查 | `npm run lint` | **PASS**（0 错误） |
| 生产构建 | `npm run build` | **PASS**（346 ms） |
| 网格与逻辑单测 | `npm test` | **PASS**（10/10） |
| 骨架规则 / 增量 / 演示岛 + 全套 17 项不变量 | `npx tsx --test src/skeleton/rules.test.ts src/skeleton/incremental.test.ts src/game/islands.test.ts src/skeleton/invariants.test.ts src/render/looks/miniature/geometryInvariants.test.ts` | **PASS**（40/40，含 **17/17 不变量全绿**） |
| 400 体素岛素模重建 P50 / 绘制批次 | Node 基准脚本 | **15.85 ms**（≤ 16 ms） / **9**（≤ 12） |

---

## 2. 确定性截图采集与 S1 回归核对

- 采集命令：`python tools/art_gate/capture.py --out artifacts/gate/F2 --suite build_b0 --port 4175`
- 采集结果：48 张 1080p 截图完整生成，`errors: []`，`webgl_warnings: []`。
- 入画 `S1` 回归对比（`B0/shots/S1_regression.png` vs `F2/shots/S1_regression.png`）：
  - **SSIM = `0.999711`**，MAE = `0.2375`（确认宋画绢底、墨线与无色调映射设置完全未影响入画实景）。
  - 注：`capture.py` 内置默认对比旧基准 `M1_S1_r4/shots/S1_plum_boat.png` 的 SSIM 为 `0.972577`。

---

## 3. 风格确认验收图（请用户审图确认）

- 风格帧 F1（默认机位）：`artifacts/gate/F2/shots/F1_default.png`
- 风格帧 F2（22° 低视角）：`artifacts/gate/F2/shots/F2_low.png`
- 风格帧 F3（远景留白与淡出）：`artifacts/gate/F2/shots/F3_far.png`
- 接缝 18 构型拼图：`artifacts/gate/F2/B2_gallery_joints_sheet.png`
- 图鉴 14 构型拼图：`artifacts/gate/F2/B2_gallery_sheet.png`
- S1 入画回归截图：`artifacts/gate/F2/shots/S1_regression.png`

### 肉眼核图事实记录

1. **地与水（3.5）**：全屏暖绢本 `#D8CBAA` 带固定经纬纹理，四周留出纯绢白边；岛周淡染石绿 `#6E9C93` 经水渍柔边向外褪成绢底，鱼鳞网状墨水纹近密远疏；台基水岸见留白线与外侧深水带；建筑倒影以淡色晕染透过水纹呈现。
2. **色、影与金（3.3、3.6、3.7）**：无投影、无写实高光；铅白粉墙、赭石木楼、青灰砖墙、黛青屋瓦两档花青背光与工笔晕染清晰；4 层阁顶泥金宝顶（`< 1%` 像素）点睛。
3. **待用户确认点**：`F1_default.png` / `F2_low.png` 底部留白边在近景下呈轻微矩形边缘过渡（`F3_far.png` 为完整自然椭圆水渍）；请用户审图确认整体风格是否通过，或提出色调/水纹/留白边微调意见后再进入 **F3（12 套色与册页界面）**。
