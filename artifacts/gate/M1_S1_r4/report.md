# M1 单镜头竖切片 r4 交付报告（CC0 扫描高模 + 多尺度 Triplanar 做旧）

## 结论
通过（G0 全绿、G2 `S1_plum_boat` 14/14 全部 PASS 零 WARN、G3 5/5 意象与动态 100% PASS；真实扫描青苔岸石与敞口旧木船带来直观质感跨级，验证了「高精 GLB + Three.js 实时多尺度做旧 Shader」路线可行）

## 改了什么
- `public/assets/models/rock_moss_set_01/` & `assets/LICENSES.md`：引入并登记 Poly Haven CC0 摄影测量扫描湿润青苔岸石 1K GLTF（含 SHA-256）。
- `src/render/looks/cine/cineMaterials.ts`：粉墙升级为世界空间四尺度做旧 Shader（大尺度 FBM 潮湿起伏 + 垂流雨渍 + 墙根青苔 + 灰泥剥落露青砖与尖锐裂纹网络 + `dFdx/dFdy` 实时屏幕空间微法线凹凸与湿痕粗糙度对比）。
- `src/render/dressing/props.ts`：`createWoodenBoat` 新增敞口模式（`openBoat = true`），去除笨重黑弧棚，突出 CC0 风化旧木板 PBR 纹理与敞口木舟意境（对标 `r01`）。
- `src/tour/s1SliceScene.ts`、`src/render/engine.ts`、`tools/art_gate/capture_s1.py`：接入 `GLTFLoader` 加载 `rock_moss_set_01` 并挂接 `ready` Promise，确保采样等待全部高模与 PBR 贴图加载完成后截帧。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 工程与运行 | **PASS** | `tsc` 0 错误、`vite build` 296ms、`errors: []`、`webgl_warnings: []` |
| G2 `S1_plum_boat` | **14/14 PASS** | `lum_p5=0.093`、`lum_p50=0.284`、`lum_p95=0.497`、`haze=0.171`、`plum_pct=3.46%`、`palette_de=6.42`（见 `gate_s1.txt`） |
| G3 意象开关与动态 | **5/5 PASS** | `rain=3.00%`、`petals=0.90%`、`fogCards=42.18%`、`ripples=2.03%`、`motion_pct=28.63%` |
| G4 参考图对照 | r4 胜出 r3 | `artifacts/gate/M1_S1_r4/compare_S1_plum_boat.png` |

## WARN 说明
- 无（全项零 WARN）。
