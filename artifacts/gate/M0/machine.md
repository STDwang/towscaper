# M0 参考机硬件与渲染环境记录

> 本机作为 `01-验收机制.md` 第 9 节 G6 性能与加载门禁的固定参考机；后续 M1~M6 所有帧率、显存与加载数据均以此环境为准。

| 项 | 实测值 |
|---|---|
| 记录日期 | 2026-12-06 |
| 操作系统 | Windows 11 (AMD64) |
| 浏览器 / 引擎 | HeadlessChrome 159.0.8154.6 (Playwright Chromium) |
| WebGL 版本 | WebGL 2.0 (OpenGL ES 3.0 Chromium) |
| GPU 渲染器 | `ANGLE (Intel, Intel(R) Iris(R) Xe Graphics (0x000046A6) Direct3D11 vs_5_0 ps_5_0, D3D11)` |
| GPU 厂商 | `Google Inc. (Intel)` |
| 采样分辨率 | 1920 × 1080 |
| Node / npm | Node v22.23.2 / npm 10.9.8 |
| Python | Python 3.12.10 (Playwright + Pillow + NumPy) |
| 基线单帧耗时（旧版搭建态） | 演示岛 13.3 ms / 随机岛 15.9 ms |
