"""临时采集脚本：为 README / 作品橱窗生成纯净实机展示图。

复用 ?capture=1 确定性采样桥，隐藏 HUD，导出 1920x1080 PNG 到 docs/screenshots/。
用法：py tools/capture_showcase.py
"""
from __future__ import annotations

import json
from pathlib import Path

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "docs" / "screenshots"
BASE = "http://127.0.0.1:4199"

# (文件名, 岛屿, 种子, 相机预设, 时辰 0..1, 雨量, 雾度, 风力,  imagery)
SHOTS = [
    ("01-mist-dawn", "demo", None, "low", 0.06, 0.04, 0.72, 0.12, {"rain": False, "ripples": True, "petals": True, "fogCards": True, "smoke": True}),
    ("02-rain-dusk", "demo", None, "low", 0.70, 0.38, 0.34, 0.30, {"rain": True, "ripples": True, "petals": True, "fogCards": True, "smoke": True}),
    ("03-lantern-night", "demo", None, "low", 0.92, 0.0, 0.20, 0.18, {"rain": False, "ripples": True, "petals": False, "fogCards": True, "smoke": True}),
    ("04-back-street", "demo", None, "back", 0.58, 0.16, 0.32, 0.22, {"rain": True, "ripples": True, "petals": True, "fogCards": True, "smoke": True}),
    ("05-wide-canals", "demo", None, "far", 0.62, 0.22, 0.40, 0.28, {"rain": True, "ripples": True, "petals": True, "fogCards": True, "smoke": True}),
]

HUD_CSS = """
header, nav, footer, button, [role="toolbar"], [role="group"],
[aria-label], [class*="pointer-events-none"] { opacity: 0 !important; }
"""


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    errors: list[str] = []
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
        )
        page = browser.new_page(viewport={"width": 1920, "height": 1080}, device_scale_factor=1)
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        page.on("console", lambda m: errors.append(f"console.error: {m.text}") if m.type == "error" else None)
        page.goto(f"{BASE}/?capture=1", wait_until="networkidle")
        page.wait_for_function("() => Boolean(window.__JIANGNAN_CAPTURE__)")
        page.evaluate("async () => { await window.__JIANGNAN_CAPTURE__.ready; }")
        page.add_style_tag(content=HUD_CSS)

        for name, island, seed, cam, tod, rain, fog, wind, imagery in SHOTS:
            seed_arg = f", {seed}" if seed is not None else ""
            imagery_js = json.dumps(imagery)
            page.evaluate(
                f"""() => {{
                    const b = window.__JIANGNAN_CAPTURE__;
                    b.loadIsland('{island}'{seed_arg});
                    b.setBuildCameraPreset('{cam}');
                    b.setTimeOfDay({tod});
                    b.setEnvironmentSettings({{rainIntensity: {rain}, fogIntensity: {fog}, windStrength: {wind}}});
                    b.setImagery({imagery_js});
                    b.step(0.2);
                }}"""
            )
            page.screenshot(path=str(OUT / f"{name}.png"))
            print("captured", name)

        browser.close()
    print("errors:", errors[:10] if errors else "none")


if __name__ == "__main__":
    main()
