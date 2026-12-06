# T0.1 基建初始化与 G0 工程门禁打通

## 结论
通过（G0 全部 5 项检查全绿）

## 改了什么
- 基线提交 `7acc37f`：提交原有未跟踪的 `docs/`、`tools/art_gate/` 与 `src/scene/fogChunks.ts`。
- `package.json` / `package-lock.json`：包名由 `react-example` 改为 `pocket-jiangnan`；移除未使用的 `@google/genai`、`express`、`dotenv` 及冲突的旧版 `esbuild`；新增 `test` 脚本（`tsx --test src/game/gridLogic.test.ts`）并完成依赖安装。
- `.gitignore`：忽略 `artifacts/gate/*/shots/` 大体积原始截图，保留报告与缩略对照图。
- `assets/LICENSES.md`：初始化 CC0 外部素材登记表。
- `src/scene/JiangnanEngine.ts`（第 308 行）：将 Three.js 0.187 已移除的 `PCFSoftShadowMap` 替换为 `PCFShadowMap`，消除运行时 WebGL 警告（渲染行为与引擎内置回退一致）。

## 门禁结果
| 门 | 结果 | 证据 |
|---|---|---|
| G0 类型检查 | 通过 | `npm run lint`（`tsc --noEmit`）退出码 0，零错误 |
| G0 单元测试 | 通过 | `npm test` 10/10 用例全部通过（189ms） |
| G0 构建 | 通过 | `npm run build`（`vite build`）成功，耗时 323ms，产物体积 956 kB（gzip 259 kB） |
| G0 运行 | 通过 | Playwright 加载 `http://127.0.0.1:4173/`，`ERRORS: []`，`WEBGL_WARNINGS: []` |
| G0 素材登记 | 通过 | `assets/` 当前无外部素材，`assets/LICENSES.md` 已建立 |

## WARN 说明
- `vite build` 提示 `vite.config.ts` 中使用了 `__dirname` 与 chunk > 500 kB 建议，属非阻断构建提示，未触发错误。
