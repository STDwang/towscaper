# T2.5 网格扩容支持 + 新版演示岛与随机岛生成器

## 结论
通过（`generateIrregularQuadGrid` 原生支持传入 6 环生成 470 格大网格；新版 `createV2Grid` / `createV2DemoIsland` / `createV2RandomIsland` 已落地，`tsc --noEmit` 零错误，原 `gridLogic.test.ts` 10/10 与 `islands.test.ts` 3/3 全部通过）。

## 改了什么
- `src/game/islands.ts`：新增 v2 大网格与岛屿生成器：
  - `createV2Grid(seed = 202605)`：调用 `generateIrregularQuadGrid(seed, 6)` 生成 6 环大网格（默认种子实测 **470 格**，零破坏原有默认 3 环调用）。
  - `createV2DemoIsland(grid)`：基于第 0 层台基新规则编排江南水乡演示岛，稳定包含 C04/C14 沿河 2 层 6 格长屋街区（含 2 格宽临水台基）、C05 异色分户马头墙、C10 跨水石拱廊桥、C12 独立单格 4 层高阁，以及充足的临水空台基与开阔水面。
  - `createV2RandomIsland(grid, seed)`：基于确定性 mulberry32 PRNG 生成多聚落沿河随机水乡岛（严禁 `Math.random()`）。
- `src/game/islands.test.ts`：验证 6 环大网格拓扑与格数（≥ 300，实测 470）、演示岛经 `evaluateSkeleton` 产出的全部构型与挂点（长屋、马头墙 `horseHeadTop`、石拱廊桥 `arch_bridge`、4 层阁 `tower` + `spire`、沿河街屋及 `chimney`/`tree_spot`/`boat_spot`/`eave_corner`/`rain_chain`），以及 10 个不同种子随机岛的确定性与稳定求值。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 编译与类型检查 | 通过 | `npm run lint`（`tsc --noEmit`）退出码 0，零错误 |
| G5 现有拓扑回归 | 通过 | `npm test`（`tsx --test src/game/gridLogic.test.ts`）：10/10 pass, 0 fail (193.34 ms) |
| G5 新版大网格与岛屿生成 | 通过 | `npx tsx --test src/game/islands.test.ts`：3/3 pass, 0 fail (334.49 ms)；6 环默认网格实测 470 格 |
| 静态隔离检查 | 通过 | `src/game/islands.ts` 与 `src/game/islands.test.ts` 检索 `from 'three'` 与 `Math.random(` 命中 0 条 |
| G1–G4 / G6 | 未运行 | 本任务卡仅涉及网格与岛屿数据生成，不涉及渲染与浏览器截图 |

## WARN 说明
无。

## 评审意见（原文）
未运行（本任务卡无视觉渲染改动，不进入 G4 参考图评审）。

## 截图
无（纯数据生成与单元测试任务卡）。

## 遗留问题
- `docs/03-搭建玩法与骨架设计.md` 第 2 节提到的「6 环实际格数在 M2 实测后记入本表」（默认 seed=202605 实测 470 格）待主控统一回写文档。
