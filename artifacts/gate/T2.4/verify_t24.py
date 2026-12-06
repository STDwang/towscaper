"""M2-T2.4 浏览器端自动化验收与 1920x1080 素模演示岛截图脚本。"""
from __future__ import annotations

import json
import subprocess
import sys
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(r"D:\Ai_RedTool\red_towscaper")
OUT_DIR = ROOT / "artifacts" / "gate" / "T2.4"
SHOTS_DIR = OUT_DIR / "shots"
SHOTS_DIR.mkdir(parents=True, exist_ok=True)


def wait_server(url: str, timeout: float = 20.0) -> None:
    import urllib.request
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as r:
                if r.status == 200:
                    return
        except Exception:
            time.sleep(0.25)
    raise RuntimeError(f"Preview server did not start at {url}")


def main() -> int:
    port = 4179
    base_url = f"http://127.0.0.1:{port}"
    proc = subprocess.Popen(
        ["npx", "vite", "preview", "--port", str(port), "--host", "127.0.0.1", "--strictPort"],
        cwd=str(ROOT),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        shell=(sys.platform == "win32"),
    )

    results: dict = {
        "console_errors": [],
        "webgl_warnings": [],
        "checks": {},
    }

    try:
        wait_server(base_url)

        with sync_playwright() as p:
            browser = p.chromium.launch(
                headless=True,
                args=["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
            )

            # ---------------------------------------------------------
            # Session A: ?capture=1 截图 B1_v2_build.png + CaptureBridge 验证
            # ---------------------------------------------------------
            cap_page = browser.new_page(viewport={"width": 1920, "height": 1080})
            cap_page.on("pageerror", lambda e: results["console_errors"].append(f"capture pageerror: {e}"))

            def on_cap_console(msg):
                if msg.type == "error":
                    results["console_errors"].append(f"capture console.error: {msg.text}")
                elif "webgl" in msg.text.lower() and msg.type in ("warning", "error"):
                    results["webgl_warnings"].append(f"capture console.{msg.type}: {msg.text}")

            cap_page.on("console", on_cap_console)
            cap_page.goto(f"{base_url}/?capture=1", wait_until="networkidle")
            cap_page.wait_for_function("() => Boolean(window.__JIANGNAN_CAPTURE__)")
            cap_page.evaluate("async () => { await window.__JIANGNAN_CAPTURE__.ready; }")

            # 隐藏 HUD 拍一张干净的素模演示岛全景（进入拍照模式？不，build_overview 可直接截，按正常预览画面或干净画布）
            # 先按正常画面推进 0.5s 截图 B1_v2_build.png
            cap_page.evaluate(
                """() => {
                  const b = window.__JIANGNAN_CAPTURE__;
                  b.loadIsland('demo');
                  b.setMode('build');
                  for (let i = 0; i < 10; i++) b.step(0.05);
                }"""
            )
            shot_path = SHOTS_DIR / "B1_v2_build.png"
            cap_page.screenshot(path=str(shot_path))
            build_tel = cap_page.evaluate("() => window.__JIANGNAN_CAPTURE__.getTelemetry()")
            cap_hash = cap_page.evaluate("() => window.__JIANGNAN_RENDER_HASH__ || ''")
            initial_demo_blocks = int(cap_page.evaluate("() => document.body.dataset.blocks || '0'"))

            # 测试 CaptureBridge.applyEdits 真实增量编辑
            cap_page.evaluate(
                """() => {
                  const b = window.__JIANGNAN_CAPTURE__;
                  b.applyEdits([
                    { op: 'add', quadId: 0, y: 0, palette: 'ink' },
                    { op: 'add', quadId: 0, y: 1, palette: 'ink' },
                    { op: 'add', quadId: 0, y: 2, palette: 'ink' },
                    { op: 'add', quadId: 0, y: 3, palette: 'ink' },
                    { op: 'add', quadId: 0, y: 4, palette: 'ink' },
                    { op: 'add', quadId: 0, y: 5, palette: 'ink' },
                    { op: 'add', quadId: 0, y: 6, palette: 'ink' },
                  ]);
                  b.step(0.05);
                }"""
            )
            after_edits_blocks = int(cap_page.evaluate("() => document.body.dataset.blocks || '0'"))

            # 测试 gotoShot('S1', 4.0) 依然正常工作
            s1_ok = cap_page.evaluate("() => window.__JIANGNAN_CAPTURE__.gotoShot('S1', 4.0)")
            s1_tel = cap_page.evaluate("() => window.__JIANGNAN_CAPTURE__.getTelemetry()")
            cap_page.close()

            results["checks"]["capture_demo_blocks"] = initial_demo_blocks
            results["checks"]["capture_applyEdits_blocks_after"] = after_edits_blocks
            results["checks"]["capture_applyEdits_increased"] = after_edits_blocks > initial_demo_blocks
            results["checks"]["capture_gotoShot_S1_ok"] = bool(s1_ok) and s1_tel.get("shot") == "S1"
            results["checks"]["capture_build_telemetry"] = build_tel

            # ---------------------------------------------------------
            # Session B: 正常模式交互验证（点击/拖动阈值、撤销/重做、清空、存档、HUD、入画）
            # ---------------------------------------------------------
            page = browser.new_page(viewport={"width": 1920, "height": 1080})
            page.on("pageerror", lambda e: results["console_errors"].append(f"normal pageerror: {e}"))

            def on_norm_console(msg):
                if msg.type == "error":
                    results["console_errors"].append(f"normal console.error: {msg.text}")
                elif "webgl" in msg.text.lower() and msg.type in ("warning", "error"):
                    results["webgl_warnings"].append(f"normal console.{msg.type}: {msg.text}")

            page.on("console", on_norm_console)
            page.goto(f"{base_url}/", wait_until="networkidle")
            # 清空可能残留的 localStorage 后重载，确保从默认演示岛开始
            page.evaluate("() => localStorage.clear()")
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(500)

            normal_hash = page.evaluate("() => window.__JIANGNAN_RENDER_HASH__ || ''")
            results["checks"]["render_hash_match"] = (normal_hash == cap_hash) and bool(normal_hash)

            # 检查 HUD：无「灯市」按钮，有「入画」、撤销、重做、清空
            has_lantern_btn = page.get_by_role("button", name="灯市").count() > 0
            has_tour_btn = page.locator('[data-testid="btn-tour-toggle"]').count() == 1
            has_undo_btn = page.locator('[data-testid="btn-undo"]').count() == 1
            has_redo_btn = page.locator('[data-testid="btn-redo"]').count() == 1
            has_clear_btn = page.locator('[data-testid="btn-clear"]').count() == 1

            results["checks"]["no_lantern_button"] = not has_lantern_btn
            results["checks"]["hud_buttons_present"] = (
                has_tour_btn and has_undo_btn and has_redo_btn and has_clear_btn
            )

            base_blocks = int(page.evaluate("() => document.body.dataset.blocks || '0'"))

            # 测试 1：移动 5px 松开触发点击加块（选画面中心偏右一点的水面/建筑位置，确保命中网格）
            cx, cy = 960, 540
            page.mouse.move(cx, cy)
            page.mouse.down(button="left")
            page.mouse.move(cx + 3, cy + 4)  # hypot(3, 4) = 5.0px < 6px
            page.mouse.up(button="left")
            page.wait_for_timeout(200)
            after_5px_blocks = int(page.evaluate("() => document.body.dataset.blocks || '0'"))
            results["checks"]["move_5px_triggers_add"] = (after_5px_blocks == base_blocks + 1)
            results["checks"]["blocks_base"] = base_blocks
            results["checks"]["blocks_after_5px"] = after_5px_blocks

            # 测试 2：移动 8px 松开不触发加块（算拖动旋转视角）
            page.mouse.move(cx, cy)
            page.mouse.down(button="left")
            page.mouse.move(cx + 8, cy)  # dist = 8.0px >= 6px
            page.mouse.up(button="left")
            page.wait_for_timeout(200)
            after_8px_blocks = int(page.evaluate("() => document.body.dataset.blocks || '0'"))
            results["checks"]["move_8px_does_not_add"] = (after_8px_blocks == after_5px_blocks)
            results["checks"]["blocks_after_8px"] = after_8px_blocks

            # 测试 3：点击撤销 / 重做按钮生效
            page.locator('[data-testid="btn-undo"]').click()
            page.wait_for_timeout(150)
            after_undo_blocks = int(page.evaluate("() => document.body.dataset.blocks || '0'"))
            results["checks"]["undo_button_works"] = (after_undo_blocks == base_blocks)

            page.locator('[data-testid="btn-redo"]').click()
            page.wait_for_timeout(150)
            after_redo_blocks = int(page.evaluate("() => document.body.dataset.blocks || '0'"))
            results["checks"]["redo_button_works"] = (after_redo_blocks == base_blocks + 1)

            # 测试 4：清空无需确认框且可撤销
            page.locator('[data-testid="btn-clear"]').click()
            page.wait_for_timeout(150)
            after_clear_blocks = int(page.evaluate("() => document.body.dataset.blocks || '0'"))
            page.locator('[data-testid="btn-undo"]').click()
            page.wait_for_timeout(150)
            after_clear_undo_blocks = int(page.evaluate("() => document.body.dataset.blocks || '0'"))
            results["checks"]["clear_and_undo_works"] = (
                after_clear_blocks == 0 and after_clear_undo_blocks == base_blocks + 1
            )

            # 测试 5：刷新页面后从 localStorage 恢复改动后的体素数
            page.reload(wait_until="networkidle")
            page.wait_for_timeout(400)
            reloaded_blocks = int(page.evaluate("() => document.body.dataset.blocks || '0'"))
            results["checks"]["persist_reload_restores"] = (reloaded_blocks == base_blocks + 1)

            # 测试 6：点击「入画」进入 tour 模式，再点「返回筑屋」切回 build 模式
            page.locator('[data-testid="btn-tour-toggle"]').click()
            page.wait_for_timeout(400)
            tour_mode = page.evaluate("() => document.body.dataset.viewMode || ''")
            tour_btn_text = page.locator('[data-testid="btn-tour-toggle"]').inner_text()
            page.locator('[data-testid="btn-tour-toggle"]').click()
            page.wait_for_timeout(300)
            back_mode = page.evaluate("() => document.body.dataset.viewMode || ''")
            results["checks"]["tour_toggle_works"] = (
                tour_mode == "tour" and "返回筑屋" in tour_btn_text and back_mode == "build"
            )

            page.close()
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()

    summary_path = OUT_DIR / "verify_result.json"
    summary_path.write_text(json.dumps(results, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(results, ensure_ascii=False, indent=2))

    all_ok = (
        len(results["console_errors"]) == 0
        and len(results["webgl_warnings"]) == 0
        and all(
            v is True
            for k, v in results["checks"].items()
            if isinstance(v, bool)
        )
    )
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
