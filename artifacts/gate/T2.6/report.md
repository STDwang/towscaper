# T2.6 增量求值 + 撤销重做栈 + 存档导入导出与 G5 机器项门禁

## 结论
通过（增量求值器 `SkeletonSession`/`applyEditIncremental`、256 步撤销重做栈 `VoxelHistory`、存档导入导出 `persist.ts` 全部落地；G5 机器项 4/4 通过，400+ 体素岛单次编辑骨架更新 P50=0.352 ms、P95=0.957 ms、Max=1.112 ms，远低于 8 ms 门禁）。

## 改了什么
- `src/skeleton/rules/anchors.ts`：将 R19 烟囱哈希 salt 去耦合为纯局域常量 `500`（不再依赖全局 `mass.id`），确保远处增删体块不导致未变动建筑烟囱跳变。
- `src/skeleton/incremental.ts`：实现 `SkeletonSession` 与函数式封装 `applyEditIncremental(prevSkeleton, grid, voxels, edit, seed)`，按格子缓存局域台基/池/天井院/环境挂点、按体块缓存墙/屋面/支撑/特征/挂点，单次编辑仅重算受影响邻域与接触体块，再按确定性顺序轻量重编号，与全量 `evaluateSkeleton` 严格深度相等。
- `src/game/history.ts`：实现 `VoxelHistory`（默认 256 步，支持 ≥ 200 步连续撤销/重做），基于正反向差量记录单块放置、删除与一键清空（清空可完整撤销）。
- `src/game/persist.ts`：实现版本化确定性岛屿序列化 `serializeIsland` / `deserializeIsland` 以及 `localStorage` 适配接口（`saveIslandToStorage`、`loadIslandFromStorage`、`clearIslandStorage`，支持注入 `StorageLike` 与非法文本容错）。
- `src/skeleton/incremental.test.ts`：新增 G5 机器项测试套件，覆盖 20 组随机编辑增量一致性、200 步撤销/重做含清空恢复、存档导出导入往返一致性、以及 400 体素大网格单次编辑 P50/P95/Max 耗时门禁。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 编译与类型检查 | 通过 | `npm run lint`（`tsc --noEmit`）退出码 0，零错误 |
| G5 现有拓扑回归 | 通过 | `npm test`（`tsx --test src/game/gridLogic.test.ts`）：10/10 pass, 0 fail (165.89 ms) |
| G5 骨架全规则与图鉴（C01–C14） | 通过 | `npx tsx --test src/skeleton/rules.test.ts`：16/16 pass, 0 fail (276.94 ms) |
| G5 增量、撤销重做、存档与性能 | 通过 | `npx tsx --test src/skeleton/incremental.test.ts`：4/4 pass, 0 fail；`quads=470, voxels=442, edits=60 -> P50=0.352ms, P95=0.957ms, Max=1.112ms`（均 ≤ 8 ms） |
| 静态隔离检查 | 通过 | `src/skeleton/**/*.ts`、`src/game/history.ts`、`src/game/persist.ts` 检索 `from 'three'` 与 `Math.random(` 命中 0 条 |
| G1–G4 / G6 | 未运行 | 本任务卡仅涉及骨架增量、历史与存档纯逻辑层，不涉及渲染与浏览器截图 |

## WARN 说明
无。

## 评审意见（原文）
未运行（本任务卡无视觉渲染改动，不进入 G4 参考图评审）。

## 截图
无（纯逻辑与数据层任务卡）。

## 遗留问题
- 素模外观渲染、悬停预览及浏览器端点击/拖动区分留待 M2 渲染与交互任务卡对接。
