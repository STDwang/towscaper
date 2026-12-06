# T2.3 素模外观：由 Skeleton 生成搭建模式的简洁浅色体块

## 结论
通过（`buildMiniatureLook(skeleton)` 已落地，完整覆盖台基、墙段、马头墙、门窗/美人靠、4 类屋面与起翘檐角、4 类支撑与 4 类空间特征；采用零临时对象分配的 TypedArray 按材质合并桶，400 体素岛重建仅 7 个 Mesh，P50=5.392 ms、P95=9.249 ms、Max=10.707 ms，全部 ≤ 16 ms，`lint` / `test` / `build` 零错误）。

## 改了什么
- `src/render/looks/miniature/buildMiniatureSkeleton.ts`：
  - 导出 `buildMiniatureLook(skeleton: Skeleton): { group: THREE.Group; dispose(): void }`；
  - 采用基于 `Float32Array`/`Uint32Array` 的 `GeometryBucket` 按 8 类低饱和哑光材质（浅石灰台基、`ink`/`wood`/`slate` 三色微偏浅灰白墙体、深青灰屋面、简洁旧木构件、深灰青门窗凹槽、静谧灰绿池院点缀）合并缓冲几何；
  - 完整渲染 `plinths`（驳岸压顶 + R2 3 级入水河埠头）、`walls`（实体厚墙 + R10 三角山花 + R5 三叠阶梯马头墙配瓦帽 + R6/R7/R8 窗/门/铺面/临水后门石阶/挑出美人靠）、`roofs`（`gable`/`lean_to` 屋脊双坡与单坡披檐、`courtyard` 四水归堂内坡天井、`spire` 攒尖顶与宝顶、`eaveCorners` 起翘角翼）、`supports`（`corbel` 双斜撑、`stilt` 四柱吊脚与横枋、`arch_bridge`/`street_arch` 6 段青石半圆拱券）与 `features`（`pavilion` 亭柱、`tower` 逐层腰檐、`pond` 冬末残荷细梗、`courtyard_yard` 中庭地砖）；
  - `dispose()` 严格释放全部自建 `BufferGeometry` 与 `MeshStandardMaterial` 并清空 `group`，防显存泄漏。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 编译与类型检查 | 通过 | `npm run lint`（`tsc --noEmit`）退出码 0，零错误 |
| G0 生产构建 | 通过 | `npm run build`（`vite build`）退出码 0，252 ms |
| G5 现有拓扑回归 | 通过 | `npm test`（`tsx --test src/game/gridLogic.test.ts`）：10/10 pass, 0 fail (151.72 ms) |
| G5 素模重建耗时（400 体素 ≤ 16 ms） | 通过 | 6 环大网格 400 体素实测 30 轮：`meshes=7, P50=5.392ms, P95=9.249ms, Max=10.707ms`（均 ≤ 16 ms） |
| G1–G4 / G6 | 未运行 | 尚未接入 `engine.ts` 渲染画面，留待 T2.4 交互接入与浏览器素模截图对比 |

## WARN 说明
无。

## 评审意见（原文）
未运行（本任务卡仅交付独立素模生成器模块，待 T2.4 接入 `engine.ts` 后进行素模截图评审）。

## 截图
无（待 T2.4 接入交互与引擎后采集 C01–C14 素模基准图）。

## 遗留问题
- 本模块暂未接入 `src/render/engine.ts`（按任务卡边界严禁修改 `engine.ts`），待 T2.4 统一切换。
