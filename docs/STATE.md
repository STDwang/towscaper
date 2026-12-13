# 项目状态

更新时间：2026-12-09

## 当前阶段

- 主线：口袋江南搭建模式；按用户最新确认的需求推进，不以旧项目文档快照替代当前仓库。
- 进度：已完成 **S0-OPT 前置合批优化**、**S1 时辰与光照（晨 / 午 / 暮 / 夜）**、**S2 生活自生**、**S3 生灵**、**S4 天气意象**、**S5 声音与空间声景** 及 **S6 落块反馈链**（`artifacts/gate/S6/report.md`、`telemetry.json`、四帧反馈链实拍 `artifacts/gate/S6/motion/s6_chain_*.png` 及随手搭 10 块四时辰核验 `artifacts/gate/S6/shots/s6_tenblock_*.png`）。
- **状态：S0–S6 全部任务卡开发与自检门禁已全部通过（36/36 基线视角实测 `10–12 DC ≤ 12`，20 次连点压测 `10 DC`，0 PointLight，0 Error，90/90 单测通过），已就绪交付用户终审。**

## 2026-12-13 体验与适配优化

- 窄屏（375px）适配：顶栏 / 底栏不再溢出；手机端工具按钮仅显示图标，时辰天气面板内新增「音效 / 雅乐」开关；「更多」菜单移出横滑容器，不再被截断。
- 相机：开场按屏幕比例完整框住整座岛；复位取景纵横分算（竖屏不再过远）；导入存档与展开短链后自动取景。仅影响非 capture 模式，门禁机位不变。
- 修复：导出的 `.txt` 画卷此前无法再导入（文件选择器仅接受 `.json`）。
- 偏好持久化 `pocket_jiangnan_prefs_v1`（静音、雅乐、声景音量、设色）；首次点任意位置（含 HUD）即解锁音频；页面已打开时粘贴短链（hashchange）可直接展开。
- 体验：空岛引导、首次操作提示（`pocket_jiangnan_tips_seen_v1`）、Esc / 点外部收起抽屉与菜单、`B` 筑屋 / `X` 拆除快捷键、清空后提示可撤销、删除画卷二次确认、提示条不再互相遮挡、抽屉细墨滚动条、favicon 与 theme-color。
- `npm test` 现运行全部 `src/**/*.test.ts`（110/110 通过）。

## 已确认决策

- 时辰系统默认：晨。
- 参考策略：**B1（2026-12-09 用户改定）**，AI 生成概念图作主参考，仅存 `docs/refs/concept/`（`AI_` 前缀），不进游戏和 `assets/`；生成流程与提示词见 [`docs/prompts/AI-Studio-概念图提示词.md`](prompts/AI-Studio-概念图提示词.md)。原 B2 真实照片锁定集降为辅助对照。
- 灯火表现：C1，界画青绿中的墨线 + 暖金晕染。
- 参考集：AI 概念图锁定集已完成全部 10 张锁定（`docs/refs/concept/`，见 [`docs/refs/concept/index.md`](refs/concept/index.md)：`AI_C00_anchor`、`AI_C01_dawn`–`AI_C04_night`、`AI_C11_landing`–`AI_C14_bridge`、`AI_C20_props_sheet`）；原 B2 摄影参考 8 个锁定项与 24 个候选位见 [`docs/refs/locked/index.md`](refs/locked/index.md)，作辅助对照。所有参考图不进入游戏或 `assets/`。
- 性能硬门禁：搭建模式 Draw Calls ≤12；桌面 1080p 稳定 60fps；本轮未调整阈值。

## 本轮完成

- 恢复 J4 层间楼梯：规则、几何渲染和 J16 回归测试；楼梯几何进入既有木作批次。
- 修复乌篷船顶两侧檐梁坐标遗漏横向向量导致的完全重叠，屋面几何不变量恢复通过。
- 为 J4 增加批次测试，确认有楼梯时不增加 Mesh 数量；候选规则使用体素索引集合并只为最终采用的楼梯分配 ID。
- 新增氛围研究初稿、提案附录文字设定、24 个参考候选位及 8 项首轮锁定，并实际检查锁定图片。
- 按 B1 策略生成并锁定全部 10 张界画青绿 AI 概念参考图（`C00`、`C01–C04`、`C11–C14`、`C20`），全部转为 PNG 隔离存放在 `docs/refs/concept/` 并登记至 `docs/refs/concept/index.md`。
- 完成 **S0 性能与画面基线**（`artifacts/gate/S0/report.md`、`telemetry.json` 及 9 张 1080p 基线截图）。
- 完成 **S0-OPT 前置合批优化**（`artifacts/gate/S0-OPT/report.md`、`telemetry.json` 及 9 张 1080p 核验截图）：全 9 机位从 `46–130 DC` 降至 `10–11 DC ≤ 12`，零视觉回退。
- 完成 **S1 时辰与光照（晨 / 午 / 暮 / 夜）**（`artifacts/gate/S1/report.md`、`telemetry.json` 及 20 张 1080p 核验截图）：
  - `environmentSettings.ts` 实现连续 `0..1` 四时辰插值与 15 项天空/雾气/水面/光影色盘令牌，联动太阳高度角、方位角、光照强度、炊烟浓淡与窗灯/檐灯/河灯曲线。
  - `buildMiniatureSkeleton.ts`、`silkWater.ts`、`atmosphere.ts` 接入四时统一光照与 **C1 墨线窗格 + 暖金晕染**（确定性哈希暮色逐窗点亮 + 檐下灯笼 + 河灯，全部合批零增量、0 PointLight、建筑正面与水面倒影同步呈现）。
  - `persist.ts`、`engine.ts`、`App.tsx`、`HudOverlay.tsx` 接入 `timeOfDay` 存档持久化（兼容旧存档默认 `0`）、`晨/午/暮/夜` 快捷按钮、天气预设与时辰解耦及夜间左上角题款月白自适应。
- 完成 **S2 生活自生**（`artifacts/gate/S2/report.md`、`telemetry.json` 及 36 视角 1080p 终轮核验截图 `artifacts/gate/S2/shots/r2_*.png`）：
  - `src/skeleton/props.ts` 扩展并导出 12 类生活细节规范表 `LIFE_PROP_SPECS`，涵盖连续石栏杆、庭院小树、石绿盆栽、青釉盆梅、堆叠坛罐、江南竹椅、木条凳、露台与巷子窗外微风晾衣、河埠头石灯、檐角/凹角/门楣灯笼、荷花河灯与乌篷小船。
  - `buildMiniatureSkeleton.ts` 与 `inkLinePass.ts` 接入 `aBirth.y = 3` 微风摆动（0 新增 Draw Calls）、屋顶砖烟囱、白昼朱红/暮夜暖金檐灯与八角荷花河灯；`engine.ts` 升级柔边 Fresnel 水墨炊烟羽。
- 完成 **S3 生灵**（`artifacts/gate/S3/report.md`、`telemetry.json`、36 视角 1080p 截图及 4 帧连续动效核验 `artifacts/gate/S3/motion/s3_motion_r2_*.png`）：
  - `src/skeleton/wildlife.ts` 新增纯逻辑确定性生灵规划器与数量封顶表 `WILDLIFE_CAPS`（麻雀 4、白鹭 3、晒太阳屋顶猫 2、慢漂乌篷船 2、撑油纸伞行人 2，合计 13 实例），严格保障停歇/落地零悬空、屋顶猫避烟囱、慢漂乌篷船 36 点闭合水道净空 `>= 1.20` 绝不穿模、撑伞行人严格沿连通空台基临水步道往返。
  - `src/render/dressing/livingWorld.ts` 将全部 5 种生灵合批进单一 `InstancedMesh`（`living-world-instanced`，替换原 `sparrow-flock-instanced`，净增 **0 Draw Calls**），通过顶点着色器实现收翼/展翼振翅、飞鹭收腿、猫尾缓摇与呼吸起伏、船尾摇橹与行人步履油纸伞微倾。
  - `src/render/engine.ts` 接入麻雀与白鹭建拆邻近惊飞与数秒后归巢停歇，以及慢漂乌篷船船尾细水痕涟漪。
- 完成 **S4 天气意象**（`artifacts/gate/S4/report.md`、`telemetry.json` 及 11 张多天气/暮夜雨景对比 + 36 视角基线核验 `artifacts/gate/S4/shots/s4_r2_*.png`）：
  - `src/render/environmentSettings.ts` 新增纯确定性 `computeWeatherImageryState`，与既有雨/雾/风滑杆及四套天气预设（`晴岚 / 烟雨 / 骤雨 / 晨雾`）完全统一。
  - `src/render/env/weatherFx.ts` 与 `src/render/engine.ts` 将斜风细雨、真实檐角/雨链垂滴（按落点区分台基与水面）、宋画胭脂淡粉落梅、古绢绒毛柳絮与檐尖凝珠全部合批进原有 2 个绘制对象（净增 **0 Draw Calls**），并支持晴日隐藏雨丝仅飘落梅与柳絮。
  - `src/render/looks/miniature/silkWater.ts` 升级 3 层错相位宋画水墨同心雨点涟漪（素绢亮脊 + 淡墨暗谷），晴日归零保持平镜水面。
  - `src/render/looks/miniature/buildMiniatureSkeleton.ts` 新增 `uWetness` 实现 C1 矿物水墨雨后青石板发湿观感（逐板冷青加深、湿缝、有机浅积水天光/暮夜暖灯晕染，压制写实高光零塑料感）。
- 完成 **S5 声音与空间声景**（`artifacts/gate/S5/report.md`、`telemetry.json` 及 1080p 册页与暮色核验截图 `artifacts/gate/S5/shots/s5_*.png`）：
  - 完整审计并补全交互音效触发点：修复 `audio.ts` 全部 `Math.random()` 为确定性 PRNG 与 `scheduleMusicStep()` 兜底条件反置缺陷；补齐 `y = 0..6` 统一木鱼 + 古琴泛音五声音阶拆块/落块、建拆惊飞振翅、相机复位、留影、存档导入/导出与离散时辰/天气按钮轻叩。
  - 新增纯逻辑模块 `src/game/soundscape.ts`：实现 7 层五声音阶映射、实时相机基向量 3D 立体声声像/距离增益/空气吸收低通求解，以及 `晨 / 午 / 暮 / 夜` 差异化防疲劳稀疏环境声景调度（晨鸡、早雀、巷陌梆声、乌篷橹声、归鸟、夜虫、檐滴）。
  - `src/game/audio.ts`、`src/render/engine.ts`、`src/App.tsx`、`src/components/HudOverlay.tsx` 与 `src/capture/bridge.ts` 接入真实世界挂点 3D 空间化声场与只读诊断遥测，并将面板 `海浪雨声` 升级为 `环境声景`。
- 完成 **S6 落块反馈链**（`artifacts/gate/S6/report.md`、`telemetry.json`、四帧动效实拍 `artifacts/gate/S6/motion/s6_chain_*.png` 及随手搭 10 块四时辰核验 `artifacts/gate/S6/shots/s6_tenblock_*.png`）：
  - 新增纯逻辑确定性控制器 `src/game/placementChain.ts`：完整串起「新块落下 → 附近鸟惊飞 → 邻窗柔和暖亮（`+0.14s..+0.94s`）→ `+0.50s` 新长出生活小物破土萌发」，内置连点防堆积上限（邻窗暖亮 ≤ 4、延迟萌发 ≤ 6、逐块动画 ≤ 12、脉冲 ≤ 6）。
  - `buildMiniatureSkeleton.ts` 与 `inkLinePass.ts` 新增 4 槽 GPU `uWindowFlash[4]` 与 `aBirth.y = 4 / 5` 延迟破土动画（含晾衣架长出后接续微风摆动），填色与墨线双端同步隐现，净增 **+0 Draw Calls**、**0 PointLight**。
  - `engine.ts` 与 `capture/bridge.ts` 接入全路径反馈链、防堆积封顶与只读诊断遥测。

## S6 1080p 实测汇总（HeadlessChromium / SwiftShader 软渲染，控制台 0 Error）

- **四段反馈链实拍（`demo`，`晨·晴`，低机位）**：连续 3 次前景落块均 100% 依次触发惊飞鸟、邻屋二层窗暖金点亮、`+0.50s` 长出晾衣架/檐灯/河灯，并于 `+1.56s` 柔和归零收敛，全程 `10 DC`。
- **高频连点压测（`0.05s` 间隔连点 20 块）**：`peakActiveFlashes = 4 ≤ 4`、`peakActiveSprouts = 4 ≤ 6`、峰值 `10 DC ≤ 12`，静置 2s 后活跃动画完全归零。
- **「随手搭 10 块」四时辰核验**：空岛现搭 10 块，在 `晨 / 午 / 暮 / 夜` 四个时辰均可稳定见 6 类生活痕迹（石栏杆、晾衣架、檐灯、河灯、乌篷船及白鹭/撑伞行人等生灵），`9–10 DC`。
- **全量基线矩阵（3 岛 × 4 时辰 × 3 机位 = 36 视角）**：全 36 视角实测 **`10–12 DC ≤ 12`**（0 超标），0 活跃 PointLight，控制台 `0 Errors`。

## 验证

- `npm run lint`（`tsc --noEmit`）：通过（0 errors）。
- `npm run build`：通过。
- `npm test`：14/14 通过。
- 全套 14 个单测文件（含新增 S6 `src/game/placementChain.test.ts` 4 组测试）：总计 **90/90** 项通过。
- S6 1080p 实测（四帧反馈链序列 + 20 连点压测 + 随手搭 10 块四时辰 + 36 视角全量基线矩阵）：全部通过（`10–12 DC ≤ 12`，控制台 0 Error）。

## 阻塞与待办

1. **S0–S6 全部任务卡已交付完毕**：待用户终审截图、反馈链效果及后续微调意见。
2. 视觉/性能门禁如果需要改值，必须先停下征求用户决定。

## 尚存已知事项

- 本轮工作树包含未提交改动；未触碰无关用户更改。
- 参考文件页中的 CC BY-SA 许可要求归属署名；只在线引用，未下载图片。
