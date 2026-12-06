# T2.2 规则 R12–R19 与全部挂点 Anchors + 图鉴 C09–C14 单元测试

## 结论
通过（规则 R12–R19 与 6 类挂点全量落地，图鉴 C01–C14 全部 14 个标准构型单元测试通过，`tsc --noEmit` 零错误，原 `gridLogic.test.ts` 10/10 全过，零 `three` 与 `Math.random()` 依赖）。

## 改了什么
- `src/skeleton/rules/supports.ts`：新增结构支撑规则模块，按 R13 > R12 > R14 优先级实现挑楼斜撑（`corbel`）、石拱廊桥（`arch_bridge`）/过街楼（`street_arch`）与吊脚柱（`stilt`，自动落到下方屋面、台基或水面）。
- `src/skeleton/rules/features.ts`：新增空间与奇观规则模块，实现 R16 阁（单格达 4 层 → `Feature(kind: 'tower')`）、R17 池（四邻皆台基或房屋的空水面 → `Feature(kind: 'pond')`）与 R18 天井院（四邻皆房屋的空台基 → `Feature(kind: 'courtyard_yard')` + `Anchor(kind: 'tree_spot')`）。
- `src/skeleton/rules/anchors.ts`：新增挂点汇总模块，实现 R19 烟囱（按体块屋面格数每 6 格 1 个，确定性哈希选位 → `chimney`）、临水空台基种树点（`tree_spot`）与临水空水面泊船点（`boat_spot`，排除封闭水池）。
- `src/skeleton/rules/roofs.ts`：补齐 R16 阁顶层攒尖顶（`kind = 'spire'`, `ridge = null`，且不误报为 `pavilion`）以及临水起翘檐角的雨链挂点（`rain_chain`）。
- `src/skeleton/evaluate.ts`：接入 `evaluateSupports`、`evaluateSpatialFeatures`、`evaluateAnchors`，输出完整 `supports`、`features` 与全部 6 类 `anchors`。
- `src/skeleton/rules.test.ts`：补齐图鉴 C09–C14（含 R12、R13 廊桥与过街楼、R14 水面/台基吊脚、R16 阁、R17 池、R18 天井院、R19 烟囱及全部 6 类挂点）测试，总计 16 项单测全部通过。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 编译与类型检查 | 通过 | `npm run lint`（`tsc --noEmit`）退出码 0，零错误 |
| G5 现有拓扑回归 | 通过 | `npm test`（`tsx --test src/game/gridLogic.test.ts`）：10/10 pass, 0 fail (152.29 ms) |
| G5 骨架全规则与图鉴（C01–C14） | 通过 | `npx tsx --test src/skeleton/rules.test.ts`：16/16 pass, 0 fail (253.92 ms) |
| 静态隔离检查 | 通过 | `src/skeleton/**/*.ts` 检索 `from 'three'` 与 `Math.random(` 命中 0 条 |
| G1–G4 / G6 | 未运行 | 本任务卡仅涉及纯数据骨架规则层，不涉及渲染与浏览器截图 |

## WARN 说明
无。

## 评审意见（原文）
未运行（本任务卡无视觉渲染改动，不进入 G4 参考图评审）。

## 截图
无（纯逻辑与数据层任务卡）。

## 遗留问题
- 骨架增量求值与 400 体素 < 8 ms 性能压测留待 M2 后续任务卡实现。
