# T0.4 升级 measure.py 逐镜头门禁与 ab_sheet.py 参考图对照

## 结论
通过（九张配对参考图逐镜头门禁全部 PASS，实测值与 `spec.json` 标注完全一致）

## 改了什么
- `tools/art_gate/measure.py`：
  - `gate()` 支持直接传入 `spec.json` 的 `shots` 键名（自动合并 `profile.gates` 与 `shot.overrides`）；
  - 新增 `--verify-refs <spec.json>` 批量校验全部配对参考图；
  - 新增 `--ssim <a.png> <b.png>`（8×8 分块亮度结构相似度）与 `--diff <on.png> <off.png>`（意象开关差异像素占比）。
- `tools/art_gate/ab_sheet.py`：保留盲测 A/B 模式，新增 G4 参考图对照模式（`--refs-spec` + `--new` + 可选 `--old`），生成「左参考图 / 右本轮 / 下上一轮」对照拼图。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G2 逐镜头参考图校验 | 通过 | `python tools/art_gate/measure.py --verify-refs tools/art_gate/spec.json` 退出码 0，S1~S6 配对参考图全部 PASS（如 r01 `plum_pct=5.46`、r02 `plum_pct=10.19`、`haze=0.084`、r04/r06 `flat_pct=79.1/65.0`） |
| SSIM / Diff 自测 | 通过 | 同图 `--ssim` 输出 `1.0`，`--diff` 输出 `diff_pct=0.0` |

## WARN 说明
- 无。
