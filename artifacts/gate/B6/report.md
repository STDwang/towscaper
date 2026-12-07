# B6 任务卡验收报告：落墨动画、删除淡墨痕、墨线水纹、悬停提示与水面格线

- **任务卡**：`B6`（`docs/06` 第 3.8 节、`docs/05` 第 6.1、6.2 节）
- **日期**：2026-12-07
- **结论**：通过（全部门禁、40/40 单测、`B3_place` 6 帧落墨过渡、`B4_hover` 建造/拆除悬停提示与水面淡墨格线、`S1` 入画回归均通过肉眼核查）

## 1. 改动清单

1. **合并网格逐块「落墨」与邻居微弹**（`src/render/looks/miniature/buildMiniatureSkeleton.ts`、`src/render/looks/miniature/inkLinePass.ts`）
   - `GeometryBucket` 新增逐顶点 `aAnchor`（格底面中心）与 `aBirth`（`birthTime, animMode`）属性，共享 `miniatureDetailUniforms.uTime`。
   - 顶点着色器（与 `InkLinePass` 离屏 G-Buffer 同步）：
     - 新块（`mode=1`）：0.28s 弹性缩放 `0.85 → 1.04 → 1.0`（竖直方向滞后 0.03s，带拔起手感），墨线轮廓与填色严丝合缝；
     - 邻居变形（`mode=2`）：0.15s 轻微挤压回弹 `1.0 → 0.96 → 1.0`，不闪跳。
   - 片元着色器：前 0.10s 留白凸显墨线轮廓，随后 0.18s 矿物颜料由外缘向中心晕染填满；连续快速点击立即响应不阻塞。
2. **删除褪色与原处淡墨痕**（`src/render/looks/miniature/buildFeedback.ts`、`src/render/engine.ts`）
   - `createDemolishInkSystem` 实现删除三段反馈：颜色先褪（0.00–0.08s）→ 墨线轮廓淡去（0.08–0.18s）→ 原处留下一小片径向淡墨晕痕在 0.60s 内缓缓扩散消散，同时触发相邻体块 0.15s 微弹。
3. **落水面墨线水纹**（`src/render/engine.ts`）
   - 搭建模式下水纹改为深墨青细环（`#2B4243`），0.60s 内向外扩散淡出；入画模式保留冷白水波。
4. **泥金/朱砂悬停提示与水面淡墨格线**（`src/render/looks/miniature/buildFeedback.ts`、`src/render/engine.ts`）
   - `createHoverPreview`：搭建时以泥金线（`#C79E4C`）+ 底面加宽泥金轮廓带 + 18% 极淡铅白（`#F4EFE2`）半透明体块标识落点；删除时切换为朱砂线（`#C2452F`）+ 28% 淡朱砂泛红；格子切换做 0.06s 平滑过渡，无效位置隐藏提示并切换禁止光标（`not-allowed`）。
   - `createWaterGridOverlay`：平时隐藏，悬停时在指针周围半径 `2.5` 内淡显淡墨色（`#2A2218`）不规则四边网格线，径向平滑淡出。
5. **五声音阶连点音高游走**（`src/game/audio.ts`）
   - `playPlace(y)` 在 0.45s 内连续同层点击时在五声音阶相邻音随机游走，避免机械重复。

## 2. 自动化门禁与实测指标

| 检查项 | 结果 | 实测数据 |
| --- | --- | --- |
| `npm run lint`（`tsc --noEmit`） | PASS | 0 错误 |
| `npm test`（`gridLogic.test.ts`） | PASS | 10 / 10 |
| 骨架与几何不变量测试套件 | PASS | 40 / 40（17 / 17 不变量全绿） |
| `npm run build` | PASS | 412 ms，0 报错 |
| `B3_place` 6 帧落墨变化 | PASS | 落块区 `00 vs 02` 像素差异 `22.44%`，`00 vs 05` `19.54%`，`03 vs 05` `3.98%` |
| `S1_regression.png` 入画回归 | PASS | `B0 vs B6` SSIM = `0.997681`（≥ 0.99） |
| 控制台错误 / WebGL 警告 | PASS | 0 errors / 0 warnings |

## 3. 核图记录

- `shots/B4_hover_build.png`：右下前景台基顶面清晰显示泥金线框 + 底面加宽泥金轮廓带 + 极淡铅白半透明体块，周边水面淡显半径 2.5 的淡墨不规则网格线。
- `shots/B4_hover_remove.png`：前景长屋顶层整体泛淡朱砂并勾朱砂轮廓线，明确指示待删体块。
- `shots/B3_place_00.png` → `02` → `03` → `05`：完整呈现「0.00s 白描墨线先显、面内淡绢白 → 0.12s 黛青颜料由外缘向屋脊晕染 + 弹性拔起 → 0.18s 过冲 1.04 与墨线水纹扩散 → 0.30s 回落 1.00 染满定格」。
