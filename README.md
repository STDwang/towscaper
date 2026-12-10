<p align="center">
  <img src="docs/screenshots/02-rain-dusk.png" alt="口袋江南 · 烟雨暮色" width="100%">
</p>

<h1 align="center">口袋江南 · Pocket Jiangnan</h1>

<p align="center">
  <strong>在水面落一块青石，慢慢长出一座会下雨的江南。</strong><br>
  浏览器里随手搭建的国风水乡：白墙黛瓦、拱桥高阁、乌篷船与暖灯，四时天气自行流转，搭完还能「入画」走进自己建的镇子。
</p>

<p align="center">
  <a href="https://stdwang.github.io/jiangnan/"><strong>▶ 在线试玩（GitHub Pages）</strong></a>
  ·
  <a href="https://wbapp-zx0xlufukmfj9igvb30etd.app.workbuddy.host/jiangnan/?sharecode=QLTHCY272K"><strong>国内备用入口</strong></a>
  ·
  <a href="https://github.com/STDwang/towscaper">源码</a>
</p>

---

## 01 / 画面

纯程序化生成的界画青绿水乡——没有一张外部贴图、没有一个模型文件。屋顶的瓦沟、青石板的湿痕、水面的墨线涟漪，全部来自着色器与几何生成。

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/01-mist-dawn.png" alt="晨雾中的江南"></td>
    <td width="50%"><img src="docs/screenshots/02-rain-dusk.png" alt="烟雨暮色与暖窗"></td>
  </tr>
  <tr>
    <td align="center"><sub>晨雾 · 薄雾轻笼，水面如镜</sub></td>
    <td align="center"><sub>烟雨 · 斜风细雨，逐窗点灯</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/03-lantern-night.png" alt="夜色中的灯笼水乡"></td>
    <td width="50%"><img src="docs/screenshots/04-back-street.png" alt="暮雨街巷与飞鸟"></td>
  </tr>
  <tr>
    <td align="center"><sub>夜色 · 檐灯河灯，倒影成双</sub></td>
    <td align="center"><sub>暮雨 · 白鹭掠水，乌篷靠埠</sub></td>
  </tr>
</table>

> 以上均为浏览器实机截图。项目另有一套 AI 生成的界画概念图用于内部美术对标，仅存于 `docs/refs/concept/`，**不进入游戏、不打包、不公开引用**。

## 02 / 玩法

- **随手搭建**：点水面起青石台基，屋子顺着地形长成联排长屋、马头墙、临水挑楼、石拱廊桥与凌云高阁；同一套色相邻会自动接成连续屋脊。
- **连续笔刷**：`Shift+拖拽` 一次铺 1–6 格，支持连排 / 叠层 / 片区三种走向。
- **四时与天气**：晨、午、暮、夜连续插值，配晴岚 / 烟雨 / 骤雨 / 晨雾四套预设；雨丝、落梅、柳絮、青石板湿痕同步变化。
- **活着的镇子**：油纸伞行人沿巷漫步、迎面避让，天黑归家亮窗；白鹭与麻雀自然起降，鸭子、花猫、锦鲤、雨燕各有栖地；乌篷船靠埠、白帆船走远水。
- **入画漫游**：一键降到街巷水面高度，`WASD` 漫步、`Q/E` 升降，用另一双眼睛看自己搭的江南。
- **留影与分享**：隐藏界面纯粹截图（留影模式），或把整座镇子压成一条短链发给朋友，打开即重现此城。
- **营造图鉴**：12 种江南建筑形制，亲手搭出即收录，附配方提示与试搭观摩。

## 03 / 操作

| 操作 | 桌面 | 触屏 |
|---|---|---|
| 落块 / 拆除 | 左键 / 右键 | 轻点 / 长按 |
| 旋转视角 | 左键拖拽 | 单指拖拽 |
| 缩放平移 | 滚轮 / 中键拖拽 | 双指捏合 |
| 连续铺设 | Shift + 拖拽 | 调大笔刷后拖拽 |
| 撤销 / 重做 | Ctrl+Z / Ctrl+Y | 工具栏按钮 |
| 入画 / 留影 | 工具栏「入画」「留影」 | 同左 |

## 04 / 技术

| 层 | 选型 |
|---|---|
| 渲染 | Three.js / WebGL2，自研 1.5x G-buffer 三层墨线后处理 |
| 画面 | 宋画矿物设色（12 套）· 绢纸洗染 · 鱼鳞水纹 · 湿地着色 |
| 架构 | TypeScript 严格模式 + React 19 + Vite 8 |
| 世界 | 纯逻辑确定性模拟（镇民 / 船运 / 生态 / 天气）零 Three.js 依赖 |
| 音频 | Otomusu《月夜の茶楼》BGM + Web Audio 程序化空间声景 |
| 性能门禁 | 搭建模式 10–12 Draw Calls ≤ 12，90+ 单测，S0–S6 全门禁通过 |

核心目录：

```
src/game/      确定性世界模拟：镇民、船运、生态、生长、图鉴、分享码编解码
src/skeleton/  骨架规则与图形学不变量：屋顶形制、墙角节点、生活道具
src/render/    渲染与后处理：墨线、水纹、设色、生活细节合批
src/capture/   确定性采样桥（?capture=1），供美术门禁量化验收
tools/art_gate/ 采样 / 度量 / A-B 对照脚本
artifacts/gate/ S0–S6 门禁报告与遥测数据
```

## 05 / 本地运行

```bash
npm install
npm run dev       # http://localhost:3000
npm run build     # 产物在 dist/
npm run preview
npm run lint      # tsc --noEmit
npm test
```

## 06 / 素材与授权

- **BGM**：Otomusu《月夜の茶楼 / Teahouse in the Moonlight》，站点免费商用许可（署名可选、可剪辑；不允许音频单独再分发），已归一化到 −22 LUFS 内嵌于游戏。**非 CC0**，使用遵循原站条款。
- **代码与画面**：本项目原创；世界模拟逻辑参考 `littlecity.io` 的开源思路重新实现。
- **概念参考图**：AI 生成，仅供内部美术对标，不入游戏、不公开引用。

## 07 / 状态

S0–S6 全部任务卡开发与自检门禁通过：36 视角实测 10–12 DC ≤ 12、0 活跃 PointLight、控制台 0 Error、90/90 单测通过。已上线试玩，处于流量验证阶段。

---

<p align="center">
  <a href="https://stdwang.github.io/">← 游戏橱窗</a> ·
  <a href="https://github.com/STDwang">STDwang @ GitHub</a>
</p>
