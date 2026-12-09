# 口袋江南 · AI Studio 工作提示词（概念图 / shader 原型 / 独立评审）

> 2026-12-09。依据：参考策略 B1（见 `docs/07-氛围与烟火气提案.md` 批复记录）。
> AI 概念图**只作内部参考**：只存 `docs/refs/concept/`，文件名加 `AI_` 前缀，**不进游戏、不进 `assets/`**。
> 每张锁定图在 `docs/refs/concept/index.md` 记一行：模型名、所用提示词、为什么选它。
> 后续所有新图都以 `AI_C00_anchor.png` 为输入图或对照；风格对不上的不用。

## 一、概念图（按顺序做，生图提示用英文更稳）

### 第 1 步：风格锚点 C00（多生成几张，挑 1 张锁定）

```
A small hand-built Jiangnan water-town island floating on calm water, seen from a 3/4 isometric
bird's-eye view, like a Townscaper-style miniature diorama but painted as a Song dynasty
"jiehua" (ruled-line architectural painting) in blue-green "qinglü" mineral pigments.
Whitewashed walls, dark slate-grey tiled roofs with gently upturned eave corners, stepped
"horse-head" gable walls, a small stone arch bridge, a riverside stone landing with steps,
one wooden canopy boat. Fine, even black ink outlines on every edge, like drawn with a ruler.
Flat mineral colors with soft watercolor-like gradient washes inside each color area.
The whole image sits on aged silk background color #D8CBAA with subtle woven texture.
Water is a pale malachite-green wash (#6E9C93) darkest near the island, fading into the silk
toward the edges, with fine fish-scale ink ripple lines. A thin pale line where shore meets water.
NO cast shadows, NO specular highlights, NO photorealism, NO sky, no text, no people.
Wide empty silk margin around the island. Calm, quiet, healing mood. Morning light, light mist.
```

挑图标准：墨线干净；没有投影；不像 Townscaper 换色；不像吉卜力或写实 3D。锁定后命名 `AI_C00_anchor.png`。

### 第 2 步：四个时辰 C01–C04（上传 C00 作输入，每个时辰 3 张挑 1）

```
Using the attached image as the exact style and composition reference, keep the same island,
same buildings, same camera, same ink-line jiehua blue-green style and silk background.
Only change the time of day to: <TIME>.
Still no cast shadows, no photorealistic lighting, no bloom.
```

| 文件 | `<TIME>` |
|---|---|
| `AI_C01_dawn`（默认） | early morning, thin cool blue-grey mist drifting low over the water, soft pale light, a few wisps of white cooking smoke rising from chimneys, no lights on |
| `AI_C02_noon` | clear midday, neutral slightly warm light, crisp readable details, laundry drying on bamboo poles, a boat moored at the landing |
| `AI_C03_dusk` | dusk, silk background shifts to warm grey, water turns deeper blue-green, about one third of the windows glow with small warm gold (#E8B65A) washes that bleed softly like pigment into paper, red lanterns under some eaves, long faint golden reflections in the water broken by ripples |
| `AI_C04_night` | night, deep indigo-teal ink wash over everything, outlines turn into faint gold lines so shapes stay readable, scattered warm gold windows and lanterns, a few small river lanterns floating on the water, very restrained, most of the town is dark and quiet |

### 第 3 步：四类近景 C11–C14（上传 C00 和 C02，每类 3 张挑 1）

```
Same style as the attached images (jiehua ink lines, blue-green mineral colors, silk background,
no shadows). A closer low-angle miniature view of <SCENE>, still clearly a small diorama piece.
```

| 文件 | `<SCENE>` |
|---|---|
| `AI_C11_landing` | a riverside stone landing with steps going into the water, a woman's simple ink silhouette washing clothes, a moored canopy boat |
| `AI_C12_roofs` | a rooftop skyline of overlapping tiled roofs at different heights, a cat sleeping on a ridge, sparrows on the ridge line, chimney smoke |
| `AI_C13_alley` | a narrow stone-paved alley between two-storey houses, potted plum tree, stacked pickle jars, bamboo chair, laundry overhead |
| `AI_C14_bridge` | a stone arch bridge over the canal, a tiny figure with an oil-paper umbrella crossing it, egrets on the railing |

### 第 4 步：生活小物与生灵设定表 C20

```
A clean model sheet in the same jiehua blue-green ink style on silk background, no shadows,
items arranged in a neat grid with generous spacing, each item shown from a 3/4 view, no text:
cooking smoke from a chimney, laundry on a bamboo pole, glazed water jar, stacked pickle jars,
bamboo chair, wooden bench, potted plum tree, red paper lantern (unlit and lit with gold wash),
floating river lantern, stone lantern, canopy boat, sparrow (perched and flying), egret
(standing and flying), cat (sleeping and walking), person with oil-paper umbrella (simple ink silhouette).
```

### 常见坑
- 出现投影、高光、天空或写实 3D 质感：加 `ink line painting, flat colors` 重新生成。
- 人物只用墨线剪影，不用写实人像。
- 图里不要文字，模型写的汉字基本都是错的。

## 二、窗灯 shader 原型（AI Studio Build 模式；只作原型，由编程助手移植进 `src/render/looks/miniature/`）

```
请用 three.js（版本 0.187，ES module，不用其他库）写一个单页 HTML 原型，演示"界画青绿风格的窗灯"。

【风格约束】
- 背景是绢本色 #D8CBAA，加细密的经纬纹理，纹理固定在屏幕上。
- 建筑用 MeshBasicMaterial 或自定义 ShaderMaterial 平涂矿物色，墙是粉白 #E9E2D0，瓦是黛青 #4F5D63；
  不要光照，不要阴影，不要高光。
- 轮廓用墨线（法线 + 深度边缘检测后处理，或背面外扩描边），线宽 1–2px，颜色 #2B2A28。

【场景】一排 5 栋两层江南小屋，每栋 2–4 扇窗，用简单方块拼成；下方是一片水面。

【要实现的效果】
1. 时辰滑杆 t（0 到 1），连续插值晨、午、暮、夜：底色、雾色、水色、墨线色都跟着变。
   夜里墨线比暗下来的底色亮一点，或改成淡金线，保证形体始终看得清。
2. 窗灯：从 t ≈ 0.55（暮）开始，每扇窗按 hash(窗ID) 决定点亮时间，逐盏亮起。
   亮窗：窗格是墨线，窗芯暖金 #E8B65A 平涂，外圈柔和暖金晕染，像颜料洇开，
   半径约窗宽 0.6 倍，边缘用噪声扰动。不用 bloom，不加 PointLight，晕染写在材质或屏幕空间里。
3. 水面倒影：亮窗在水里映出向下拉长的暖金竖条，透明度约 22%，用正弦波打断。
4. 性能：所有窗共用一个材质、一次 draw call（InstancedMesh 或合并几何体，窗ID写进顶点属性）。
   页面上显示 renderer.info.render.calls。

【请输出】完整单文件 HTML；另把窗灯晕染 shader 整理成可移植的 GLSL 片段，附所需 uniform 和顶点属性列表，
并说明如何接进已有的按顶点着色的合并材质。
```

## 三、独立评审（每次评审新开对话，评审方不看开发过程）

```
你是一名独立的游戏美术评审，不参与开发，只根据我给你的材料评分。要严格，宁可打低分，也不要客套。

【项目背景】「口袋江南」是一款 Townscaper 式点击搭建的江南水乡游戏。目标风格是"界画青绿"：
- 墨线界定形体，矿物色平涂加晕染；
- 绢本色底（#D8CBAA），不画投影，泥金只用在点睛处；
- 暮色和夜里的灯火画成"墨线 + 小范围暖金晕染"，不做写实光照；
- 必须一眼看出不是"Townscaper 换了颜色"。
本轮目标：画面温暖治愈，有烟火气——玩家随手搭几块，炊烟、灯火、鸟、船、晾衣等生活痕迹就会自己长出来。

【我上传的材料】
- 游戏截图：文件名格式 <场景>_<时辰>_<机位>.png；
- 10 秒录屏（如果有）；
- 锁定概念图：AI_C00 风格锚点、AI_C01–C04 四个时辰、AI_C11–C14 四类近景、AI_C20 小物设定表。
  概念图用来对照风格、氛围和烟火气密度，不要求逐像素一致。
- 本轮实测性能数值：<粘贴 Draw Calls、平均帧时间、P95 帧时间>。

【逐项 1–5 分，每项附 2–5 条具体问题，指明哪张图的哪个位置】
1. 氛围：冷暖关系、层次，雾和水能否分开。
2. 烟火气密度：每张图能数出几种生活痕迹？逐张列出。
3. 治愈感：看着舒不舒服，想不想一直看下去。
4. 风格一致：是否界画青绿，有无写实材质、投影、高光，像不像 Townscaper 换色；与概念图差距在哪。
5. 动态自然度：根据录屏判断；没有录屏写"无法评估"。
6. 性能：只核对是否满足 Draw Calls ≤ 12、1080p 稳定 60fps（平均帧时间 ≤ 16.7 ms）。

【红线检查】逐条答是或否，"是"要附图名和位置：
小物漂浮；生灵穿模；灯光闪烁或晕染过界；雾把建筑和水糊成一片、发灰发闷；像 Townscaper 换色；性能超预算。

【最后输出】
- 6 项分数、平均分，是否达到通过线（无红线、平均 ≥ 4.0、无单项低于 3）；
- 差距最大的 3 项，各给一条可执行修改建议，写成"把 X 从 A 改成 B"，不写空话；
- 与上一轮相比的变化（如果我贴了上一轮评分）。
```

评审结果贴回 `docs/STATE.md`，作为下一轮修改清单的依据。
