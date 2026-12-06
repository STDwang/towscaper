# T2.1 骨架全量求值框架与规则 R1–R11 + 图鉴 C01–C08 单元测试

## 结论
通过（骨架全量求值器与规则 R1–R11 已落地，零 `three` 依赖、零 `Math.random()`，`tsc --noEmit` 零错误，原 `gridLogic.test.ts` 10/10 与新 `rules.test.ts` 10/10 全部通过）。

## 改了什么
- `src/skeleton/constants.ts`：集中定义骨架世界尺度常量（台基高度、层高、出檐、起脊、檐角起翘）与楼层高度换算函数。
- `src/skeleton/hash.ts`：实现基于 Murmur3 fmix32 位混合的确定性哈希工具（`hashU32`、`hashFloat`、`hashChance`、`hashPick`），完全替代 `Math.random()`。
- `src/skeleton/rules/plinths.ts`：实现 R1（第 0 层石台基、临水驳岸边与 `openWater`）与 R2（临水边按确定性哈希约 1/5 出河埠头并产出 `dock` Feature/Anchor）。
- `src/skeleton/rules/masses.ts`：实现体块合并（`y >= 1` 同色共边/上下连通合并为同一 `Mass`，确定性排序并计算包围盒与 `lastEditedAt`）。
- `src/skeleton/rules/walls.ts`：实现 R3（同层同体块内部打通不生墙）、R4（外墙按外侧分类为 `water`/`street`/`roof`/`air` 并填充 `underEave`、`touchesGround`）与 R5（分户墙去重与同高屋面马头墙 `horseHeadTop = true`）。
- `src/skeleton/rules/roofs.ts`：实现 R9（屋面片共边分组、PCA 主轴屋脊、双坡出檐、贴高墙单坡披檐 `lean_to` 及贴墙收口、连续外檐口轮廓与外凸起翘檐角）、R10（短边外墙标记 `gable` 山墙且不覆盖 R5 分户墙）、R11（存在四邻同片内部格时标记 `courtyard` 内坡天井）及 C03 所需的 R15 攒尖亭基础（`spire`、`ridge = null`、`pavilion` Feature）。
- `src/skeleton/rules/openings.ts`：实现 R6（1 层临街门/铺面/窗）、R7（1 层临水后门/窗）与 R8（2 层及以上窗/临水美人靠 `balcony` 及 Feature）。
- `src/skeleton/evaluate.ts`：串联规则管线并导出 `evaluateSkeleton(grid, voxels, seed, revision)`。
- `src/skeleton/rules.test.ts`：新增 10 项 `node:test` 单元测试，覆盖确定性哈希分布、图鉴 C01–C08 全部 8 个标准构型的规则断言与快照、以及规则网格与不规则网格上的重复求值/插入顺序无关确定性测试。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 编译与类型检查 | 通过 | `npm run lint`（`tsc --noEmit`）退出码 0，零错误 |
| G5 现有拓扑回归 | 通过 | `npm test`（`tsx --test src/game/gridLogic.test.ts`）：10/10 pass, 0 fail (154.07 ms) |
| G5 骨架规则与确定性（C01–C08） | 通过 | `npx tsx --test src/skeleton/rules.test.ts`：10/10 pass, 0 fail (232.00 ms) |
| 静态隔离检查 | 通过 | `src/skeleton/**/*.ts` 检索 `from 'three'` 与 `Math.random(` 命中 0 条 |
| G1–G4 / G6 | 未运行 | 本任务卡仅涉及纯数据骨架规则层，不涉及渲染与浏览器截图 |

## WARN 说明
无。

## 评审意见（原文）
未运行（本任务卡无视觉渲染改动，不进入 G4 参考图评审）。

## 截图
无（纯逻辑与数据层任务卡）。

## 遗留问题
- 规则 R12–R14（挑楼斜撑、廊桥、吊脚柱）、R16–R19（阁、池、天井院、烟囱）及增量求值留待 M2 后续任务卡实现；当前 `supports` 返回空数组。
