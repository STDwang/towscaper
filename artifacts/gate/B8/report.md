# B8 任务卡验收报告：宋画风格生活细节（确定性生成、零悬空、零新增绘制批次）

- **任务卡**：`B8`（`docs/05` 第 4.6 节、`docs/06` 第 8 节）
- **日期**：2026-12-07
- **结论**：通过（确定性、不悬空、天井院必有树、屋脊白鹭 1–3 只、0 新增绘制批次、46/46 单测及肉眼核图全部通过）

## 1. 改动清单

1. **确定性生活细节生成器**（`src/skeleton/props.ts`）
   - 实现 `evaluateLifeProps(skeleton, seed)`，全部由 `hashFloat` / `hashChance` 确定性决策，严禁 `Math.random()`：
     - **连续石栏杆**：空台基临水边（非河埠头）约 60% 概率 + 空间聚类连续性补全，带望柱、柱头小莲瓣、寻杖横梁与地栿；
     - **盆栽与青绿小树**：天井院（`courtyard_yard`）必有一棵石绿小树；空台基 15% 概率生盆栽或小树；P4 露台角位 22% 概率生石绿盆栽；
     - **石灯**：河埠头旁台基角位 50% 概率立江南石灯；
     - **乌篷小船**：河埠头外侧水面 50% 概率系泊老船木 + 黛青竹篷小船，船底吃水 `y = 0`；
     - **水缸、晾衣杆与木条凳**：临街一层外墙根部避开门窗，确定性概率生成青釉水缸、竹竿晾衣架或江南木条凳；
     - **屋脊栖息白鹭**：全岛 1–3 只，精确落位在 `roofHeightAt` 屋脊高度上。
2. **宋代青绿界画合并网格渲染与美人靠补强**（`src/render/looks/miniature/buildMiniatureSkeleton.ts`、`src/render/engine.ts`）
   - 新增 `buildLifePropsGeometry`，将全部生活细节写入既有合并桶（`plinth`、`wood`、`roof`、`wall_ink`、`opening`、`water_accent`），**0 新增 Draw Calls**，自动享受 F1 三级墨线与 F2 工笔晕染。
   - 补全 R8 美人靠（`opening === 'balcony'`）内侧坐凳板与中腰横档，具备完整坐凳 + 靠背栏杆构造。
3. **自动化单元测试**（`src/skeleton/props.test.ts`）
   - 覆盖演示岛与 10 座随机岛确定性校验、全量小物不悬空断言（`|pos.y - supportY| <= 0.025`）、R18 天井院必生小树、全岛白鹭 1–3 只及绘制批次 ≤ 12 校验。

## 2. 自动化门禁与实测指标

| 检查项 | 结果 | 实测数据 |
| --- | --- | --- |
| `npm run lint`（`tsc --noEmit`） | PASS | 0 错误 |
| `npm test`（`gridLogic.test.ts`） | PASS | 10 / 10 |
| `props.test.ts` + 全部骨架/相机/不变量测试 | PASS | 46 / 46（B8 3/3 + B7 3/3 + 17/17 不变量全绿） |
| `npm run build` | PASS | 322 ms，0 报错 |
| 绘制批次（Draw Calls） | PASS | 演示岛 10（0 新增批次，预算 ≤ 12） |
| `S1_regression.png` 入画回归 | PASS | `B0 vs B8` SSIM = `0.997612`（≥ 0.99） |
| 控制台错误 / WebGL 警告 | PASS | 0 errors / 0 warnings |

## 3. 核图记录

- `shots/F1_default.png`、`shots/F2_low.png`：演示岛临水空台基出现连续石栏杆、河埠头旁立石灯、外侧水面系泊乌篷小船，全部稳落承托面无悬空，数量克制雅致。
- `shots/B1_random_overview.png`：随机岛中石栏杆、露台石绿盆栽、河埠头石灯与乌篷小船自然涌现，画风与宋代青绿界画完全融为一体。
- `shots/B1_build_back.png`：背面河埠头、乌篷小船与美人靠完整无穿插。
