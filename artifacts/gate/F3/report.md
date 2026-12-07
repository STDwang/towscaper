# F3 任务卡验收报告：十二套设色、旧存档兼容、演示岛配色与宋画册页界面

- **任务卡**：`F3`（`docs/06` 第 3.3、3.9、8 节）
- **日期**：2026-12-07
- **结论**：通过（全部编译、单测、17/17 骨架与几何不变量、旧存档兼容、12 套色映射、入画回归与肉眼核图均无问题）

## 1. 改动清单

1. **12 套建筑设色与旧编号兼容**（`src/game/types.ts`、`src/game/persist.ts`）
   - `PaletteId` 扩展为 12 个标准套色（`fen` 粉墙黛瓦、`zhu` 粉墙朱栏、`qing` 青瓦朱楹、`lv` 绿瓦朱楹、`xiang` 香灰鹅黄、`huang` 黄墙绿瓦、`hong` 丹墙黛瓦、`mu` 赭木黛瓦、`zhuan` 青砖灰瓦、`yan` 胭脂青瓦、`hua` 花青素墙、`mo` 墨瓦朱阁）并保留 3 个旧编号（`ink`、`wood`、`slate`）。
   - 提供 `CANONICAL_PALETTE_IDS`、`DEFAULT_PALETTE_ID = 'zhu'`、`normalizePaletteId`（`ink -> fen`、`wood -> mu`、`slate -> zhuan`）和 `toLegacyPaletteId`（12 套色按色性映射至入画实景 3 套材质）。
   - `persist.ts` 中 `VALID_PALETTES` 兼容全部 15 个编号，旧存档可读且 12 套新色可完整序列化/反序列化往返。
2. **单批次逐顶点 12 套色矿物颜料渲染**（`src/render/looks/miniature/buildMiniatureSkeleton.ts`）
   - `GeometryBucket` 新增逐顶点线性色属性 `aColor` 与零分配 `setHexColor`，`createMineralPigmentMaterial` 接入 `vVertColor`。
   - 保持 3 类墙体桶（粉墙/青砖/木楼）+ 屋面/台基/木作/泥金桶合并渲染，演示岛与 400 体素多色岛绘制批次均为 **10 Draw Calls**（≤ 12 上限）。
3. **实景入画管线兼容与零退步**（`src/render/looks/cine/cineMaterials.ts`、`src/render/looks/cine/buildCineSkeleton.ts`、`src/render/looks/miniature/materials.ts`）
   - 实景材质表键类型收敛为 `LegacyPaletteId`，`buildCineSkeleton.ts` 通过 `toLegacyPaletteId(mb.palette)` 查表，确保任意 12 套色建筑点击「入画」均可稳定进入烟雨实景。
4. **演示岛 6 套色搭配**（`src/game/islands.ts`）
   - `createV2DemoIsland` 升级为 6 套色同岛搭配：`fen`（沿河长屋）、`xiang` + `mu`（马头墙联排）、`lv`（石拱廊桥）、`qing`（4 层高阁 + 泥金宝顶）、`zhu`（临水小筑）。
5. **宋画册页风界面与 12 枚三色颜料碟**（`src/components/HudOverlay.tsx`、`src/App.tsx`、`src/render/engine.ts`）
   - 左上角竖排宋体题款「口袋江南」+ 朱文小印落于 8% 绢本留白区；
   - 右上角「入画」主动作改为一方朱文印章按钮（`#C2452F`），静音/留影/图鉴/操作条改为淡墨线框 + 轻绢底；
   - 底部色板扩为 12 枚圆形三色颜料碟（上瓦/中墙/下木），选中态带朱砂与泥金双细环，并展示套色名与建筑原型；默认底色同步改为绢本 `#D8CBAA`。

## 2. 自动化门禁与实测指标

| 检查项 | 结果 | 实测数据 |
| --- | --- | --- |
| `npm run lint`（`tsc --noEmit`） | PASS | 0 错误 |
| `npm test`（`gridLogic.test.ts`） | PASS | 10 / 10 |
| 骨架与几何不变量测试套件 | PASS | 40 / 40（含 17 / 17 不变量全绿） |
| `npm run build` | PASS | 423 ms，0 报错 |
| 旧存档兼容（`ink` / `wood` / `slate`） | PASS | 无损反序列化，映射至 `fen` / `mu` / `zhuan` |
| 12 套色往返与实景映射 | PASS | 12 / 12 全覆盖，点击「入画」切 `tour` 与返回 `build` 均正常 |
| 绘制批次（Draw Calls） | PASS | 演示岛 10 / 400 体素多色岛 10（预算 ≤ 12） |
| `S1_regression.png` 入画回归 | PASS | `B0 vs F3` SSIM = `0.997673`（≥ 0.99）；`F2 vs F3` SSIM = `0.997840` |
| 控制台错误 / WebGL 警告 | PASS | 0 errors / 0 warnings |

## 3. 核图记录

- `shots/F1_default.png`：默认视角 6 套色演示岛清晰和谐，青瓦朱楹高阁、绿瓦廊桥、粉墙黛瓦长屋、赭木与鹅黄联排层次分明，泥金宝顶占比克制。
- `shots/F2_low.png`：低角度建筑立面、石青重檐、朱栏、水线与倒影均无破绽。
- `shots/F3_far.png`：远景四周 8% 古绢留白与石绿晕染自然过渡。
- `shots/F3_hud_default.png`：完整 1080p 册页界面——左上竖排题款+朱文印、右上朱文印章「入画」、底部 12 枚三色颜料碟与轻绢底淡墨线框操作条清晰易读，不遮挡建筑主体。
- `shots/S1_regression.png`：入画实景与 B0 基准视觉一致（SSIM `0.997673`）。
