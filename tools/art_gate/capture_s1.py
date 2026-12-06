"""
口袋江南 · M1 单镜头竖切片（S1_plum_boat）专用采样与门禁脚本
用法：
  python tools/art_gate/capture_s1.py [--out artifacts/gate/M1_S1] [--port 4174]
"""
from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, default=Path("artifacts/gate/M1_S1"))
    ap.add_argument("--port", type=int, default=4174)
    args = ap.parse_args()

    out = args.out if args.out.is_absolute() else (ROOT / args.out)
    shots = out / "shots"
    shots.mkdir(parents=True, exist_ok=True)

    srv = subprocess.Popen(
        ["npx", "vite", "preview", "--port", str(args.port), "--host", "127.0.0.1", "--strictPort"],
        cwd=ROOT,
        shell=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    time.sleep(2.2)

    errors: list[str] = []
    warnings: list[str] = []
    tel: dict = {}

    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
            )
            page = browser.new_page(viewport={"width": 1920, "height": 1080})
            page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))

            def on_console(msg):
                if msg.type == "error":
                    errors.append(msg.text)
                elif "webgl" in msg.text.lower() and msg.type in ("warning", "error"):
                    warnings.append(msg.text)

            page.on("console", on_console)
            page.goto(f"http://127.0.0.1:{args.port}/?capture=1", wait_until="networkidle")
            page.wait_for_function("() => Boolean(window.__JIANGNAN_CAPTURE__)")
            page.evaluate("async () => { await window.__JIANGNAN_CAPTURE__.ready; }")
            page.add_style_tag(content="header, nav, button, .pointer-events-none { opacity: 0 !important; }")

            # 主镜头 S1 (t=4.0s)，等待 GLTF 高模与全部 PBR 贴图加载完成
            page.evaluate("() => { window.__JIANGNAN_CAPTURE__.gotoShot('S1', 4.0); }")
            page.evaluate("async () => { await window.__JIANGNAN_CAPTURE__.ready; }")
            page.wait_for_timeout(450)
            page.evaluate("() => { window.__JIANGNAN_CAPTURE__.step(0.016); }")
            page.screenshot(path=str(shots / "S1_plum_boat.png"))
            tel = page.evaluate("() => window.__JIANGNAN_CAPTURE__.getTelemetry()")

            # 0.5s 后动态帧
            page.evaluate("() => { window.__JIANGNAN_CAPTURE__.gotoShot('S1', 4.5); }")
            page.screenshot(path=str(shots / "S1_motion_b.png"))

            # 意象逐项关闭对照帧
            for key in ("rain", "petals", "fogCards", "ripples"):
                page.evaluate(
                    f"() => {{ const b = window.__JIANGNAN_CAPTURE__; b.gotoShot('S1', 4.0); b.setImagery({{ {key}: false }}); b.step(0.016); }}"
                )
                page.screenshot(path=str(shots / f"S1_no_{key}.png"))
                page.evaluate(f"() => {{ window.__JIANGNAN_CAPTURE__.setImagery({{ {key}: true }}); }}")

            browser.close()
    finally:
        srv.terminate()
        try:
            srv.wait(timeout=3)
        except Exception:
            srv.kill()

    (out / "telemetry.json").write_text(
        json.dumps({"telemetry": tel, "errors": errors, "webgl_warnings": warnings}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print("ERRORS:", errors)
    print("WEBGL_WARNINGS:", warnings)
    print("TELEMETRY:", json.dumps(tel, ensure_ascii=False))
    return 1 if (errors or warnings) else 0


if __name__ == "__main__":
    raise SystemExit(main())
