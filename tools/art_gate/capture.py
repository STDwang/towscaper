"""
口袋江南 · 确定性采样与门禁执行器（G1 / G3 / G6 基础版，M0 引入）

用法：
  python tools/art_gate/capture.py --out artifacts/gate/M0 [--port 4173] [--verify-repeat]

能力：
1. 自动拉起本地 vite preview 服务（dist/ 需已构建），以 ?capture=1 确定性模式打开页面。
2. 校验控制台零 Error、零 WebGL Warning，并断言正常模式与采样模式 renderParamsHash 完全一致（防采样作弊）。
3. 采集 B1_build_overview.png（演示岛）与 B1_random_overview.png（固定种子随机岛）。
4. 可选 --verify-repeat：连续两次独立会话确定性采样，校验 SSIM >= 0.995。
5. 采集浏览器 WebGL 显卡/版本信息写入 machine.json 与 telemetry.json。
"""
from __future__ import annotations

import argparse
import json
import platform
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]

C_FIXTURES = [f"C{i:02d}" for i in range(1, 15)]
J_FIXTURES = [f"J{i:02d}" for i in range(1, 19)]


def make_contact_sheet(
    shots_dir: Path,
    ids: list[str],
    out_path: Path,
    cols: int = 4,
    tile_w: int = 420,
) -> None:
    imgs: list[tuple[str, Image.Image]] = []
    for fid in ids:
        p = shots_dir / f"B2_gallery_{fid}.png"
        if not p.exists():
            continue
        im = Image.open(p).convert("RGB")
        im = im.resize((tile_w, round(im.height * tile_w / im.width)), Image.LANCZOS)
        imgs.append((fid, im))
    if not imgs:
        return
    tile_h = imgs[0][1].height
    pad = 12
    header = 26
    rows = (len(imgs) + cols - 1) // cols
    canvas = Image.new(
        "RGB",
        (pad + cols * (tile_w + pad), pad + rows * (header + tile_h + pad)),
        (22, 30, 34),
    )
    draw = ImageDraw.Draw(canvas)
    for idx, (fid, im) in enumerate(imgs):
        r, c = divmod(idx, cols)
        x = pad + c * (tile_w + pad)
        y = pad + r * (header + tile_h + pad)
        draw.text((x + 4, y + 6), fid, fill=(225, 235, 236))
        canvas.paste(im, (x, y + header))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)


def run_b0_suite(base_url: str, out_dir: Path, shots_dir: Path, viewport: tuple[int, int]) -> dict:
    errors: list[str] = []
    warnings: list[str] = []
    captured: list[str] = []

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
        )
        page = browser.new_page(viewport={"width": viewport[0], "height": viewport[1]})
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))

        def on_console(msg):
            if msg.type == "error":
                errors.append(f"console.error: {msg.text}")
            elif "webgl" in msg.text.lower() and msg.type in ("warning", "error"):
                warnings.append(f"console.{msg.type}: {msg.text}")

        page.on("console", on_console)
        page.goto(f"{base_url}/?capture=1", wait_until="networkidle")
        page.wait_for_function("() => Boolean(window.__JIANGNAN_CAPTURE__)")
        page.evaluate("async () => { await window.__JIANGNAN_CAPTURE__.ready; }")
        # 隐藏 HUD 确保纯净画面采样
        page.add_style_tag(content="header, nav, button, .pointer-events-none { opacity: 0 !important; }")

        # 1) B1 演示岛三视角 + F1/F2/F3 风格帧 + 随机岛
        page.evaluate("() => { const b = window.__JIANGNAN_CAPTURE__; b.loadIsland('demo'); b.setBuildCameraPreset('default'); b.step(0.05); }")
        page.screenshot(path=str(shots_dir / "B1_build_overview.png"))
        captured.append("B1_build_overview.png")
        page.screenshot(path=str(shots_dir / "F1_default.png"))
        captured.append("F1_default.png")

        page.evaluate("() => { const b = window.__JIANGNAN_CAPTURE__; b.setBuildCameraPreset('low'); b.step(0.016); }")
        page.screenshot(path=str(shots_dir / "B1_build_low.png"))
        captured.append("B1_build_low.png")
        page.screenshot(path=str(shots_dir / "F2_low.png"))
        captured.append("F2_low.png")

        page.evaluate("() => { const b = window.__JIANGNAN_CAPTURE__; b.setBuildCameraPreset('far'); b.step(0.016); }")
        page.screenshot(path=str(shots_dir / "F3_far.png"))
        captured.append("F3_far.png")

        page.evaluate("() => { const b = window.__JIANGNAN_CAPTURE__; b.setBuildCameraPreset('back'); b.step(0.016); }")
        page.screenshot(path=str(shots_dir / "B1_build_back.png"))
        captured.append("B1_build_back.png")

        page.evaluate("() => { const b = window.__JIANGNAN_CAPTURE__; b.loadIsland('random', 20261206); b.setBuildCameraPreset('default'); b.step(0.05); }")
        page.screenshot(path=str(shots_dir / "B1_random_overview.png"))
        captured.append("B1_random_overview.png")

        # 2) B4 两种悬停提示
        page.evaluate("() => { const b = window.__JIANGNAN_CAPTURE__; b.loadIsland('demo'); b.setBuildCameraPreset('default'); b.setHoverPreview('build'); b.step(0.016); }")
        page.screenshot(path=str(shots_dir / "B4_hover_build.png"))
        captured.append("B4_hover_build.png")

        page.evaluate("() => { const b = window.__JIANGNAN_CAPTURE__; b.setHoverPreview('remove'); b.step(0.016); }")
        page.screenshot(path=str(shots_dir / "B4_hover_remove.png"))
        captured.append("B4_hover_remove.png")
        page.evaluate("() => { window.__JIANGNAN_CAPTURE__.setHoverPreview('none'); }")

        # 3) B3 落块动画 6 帧（每 0.06s 一帧）
        page.evaluate("() => { const b = window.__JIANGNAN_CAPTURE__; b.loadIsland('demo'); b.setBuildCameraPreset('default'); b.triggerDemoPlace(); b.step(0.0); }")
        for idx in range(6):
            if idx > 0:
                page.evaluate("() => { window.__JIANGNAN_CAPTURE__.step(0.06); }")
            fname = f"B3_place_{idx:02d}.png"
            page.screenshot(path=str(shots_dir / fname))
            captured.append(fname)

        # 4) B2 全部 32 个图鉴构型（C01–C14 + J01–J18）
        for fid in C_FIXTURES + J_FIXTURES:
            ok = page.evaluate(f"() => {{ const b = window.__JIANGNAN_CAPTURE__; const r = b.loadGalleryFixture('{fid}'); b.step(0.016); return r; }}")
            if ok:
                fname = f"B2_gallery_{fid}.png"
                page.screenshot(path=str(shots_dir / fname))
                captured.append(fname)

        # 5) 回归检查：入画 S1 仍可正常进入且画面不退步
        page.evaluate("() => { window.__JIANGNAN_CAPTURE__.gotoShot('S1', 4.0); }")
        page.evaluate("async () => { await window.__JIANGNAN_CAPTURE__.ready; }")
        page.wait_for_timeout(350)
        page.evaluate("() => { window.__JIANGNAN_CAPTURE__.step(0.016); }")
        page.screenshot(path=str(shots_dir / "S1_regression.png"))
        captured.append("S1_regression.png")

        browser.close()

    # 自动拼图（存到 out_dir 根目录供提交与评审）
    make_contact_sheet(shots_dir, C_FIXTURES, out_dir / "B2_gallery_sheet.png", cols=4, tile_w=420)
    make_contact_sheet(shots_dir, J_FIXTURES, out_dir / "B2_gallery_joints_sheet.png", cols=4, tile_w=420)

    s1_ref = ROOT / "artifacts" / "gate" / "M1_S1_r4" / "shots" / "S1_plum_boat.png"
    s1_ssim = compute_ssim(s1_ref, shots_dir / "S1_regression.png") if s1_ref.exists() else None

    return {
        "suite": "build_b0",
        "captured_count": len(captured),
        "captured": captured,
        "s1_regression_ssim": round(s1_ssim, 6) if s1_ssim is not None else None,
        "errors": errors,
        "webgl_warnings": warnings,
    }


def compute_ssim(path_a: Path, path_b: Path) -> float:
    a = np.asarray(Image.open(path_a).convert("L"), dtype=np.float64) / 255.0
    b = np.asarray(Image.open(path_b).convert("L"), dtype=np.float64) / 255.0
    h, w = a.shape
    h2, w2 = h // 8 * 8, w // 8 * 8
    ta = a[:h2, :w2].reshape(h2 // 8, 8, w2 // 8, 8)
    tb = b[:h2, :w2].reshape(h2 // 8, 8, w2 // 8, 8)
    mu_a, mu_b = ta.mean(axis=(1, 3)), tb.mean(axis=(1, 3))
    var_a, var_b = ta.var(axis=(1, 3)), tb.var(axis=(1, 3))
    cov = ((ta - mu_a[:, None, :, None]) * (tb - mu_b[:, None, :, None])).mean(axis=(1, 3))
    c1, c2 = 0.01 ** 2, 0.03 ** 2
    ssim_map = ((2 * mu_a * mu_b + c1) * (2 * cov + c2)) / (
        (mu_a ** 2 + mu_b ** 2 + c1) * (var_a + var_b + c2)
    )
    return float(ssim_map.mean())


def run_capture_session(
    base_url: str,
    shots_dir: Path,
    viewport: tuple[int, int],
    suffix: str = "",
) -> dict:
    errors: list[str] = []
    warnings: list[str] = []
    telemetry: dict = {}
    gpu_info: dict = {}

    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            args=["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"],
        )
        # 1) 正常模式获取 renderParamsHash 与浏览器 GPU 信息
        normal_page = browser.new_page(viewport={"width": viewport[0], "height": viewport[1]})
        normal_page.goto(f"{base_url}/", wait_until="networkidle")
        normal_page.wait_for_timeout(400)
        normal_hash = normal_page.evaluate("() => window.__JIANGNAN_RENDER_HASH__ || ''")
        gpu_info = normal_page.evaluate(
            """() => {
              const c = document.createElement('canvas');
              const gl = c.getContext('webgl2') || c.getContext('webgl');
              if (!gl) return { renderer: 'unknown', vendor: 'unknown' };
              const ext = gl.getExtension('WEBGL_debug_renderer_info');
              return {
                renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
                vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
                version: gl.getParameter(gl.VERSION),
                userAgent: navigator.userAgent,
              };
            }"""
        )
        normal_page.close()

        # 2) 确定性采样模式 ?capture=1
        page = browser.new_page(viewport={"width": viewport[0], "height": viewport[1]})
        page.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))

        def on_console(msg):
            if msg.type == "error":
                errors.append(f"console.error: {msg.text}")
            elif "webgl" in msg.text.lower() and msg.type in ("warning", "error"):
                warnings.append(f"console.{msg.type}: {msg.text}")

        page.on("console", on_console)
        page.goto(f"{base_url}/?capture=1", wait_until="networkidle")
        page.wait_for_function("() => Boolean(window.__JIANGNAN_CAPTURE__)")
        page.evaluate("async () => { await window.__JIANGNAN_CAPTURE__.ready; }")

        # 演示岛（稳定推进 0.5s 后截帧）
        page.evaluate(
            """() => {
              const b = window.__JIANGNAN_CAPTURE__;
              b.loadIsland('demo');
              b.setMode('build');
              for (let i = 0; i < 10; i++) b.step(0.05);
            }"""
        )
        demo_path = shots_dir / f"B1_build_overview{suffix}.png"
        page.screenshot(path=str(demo_path))
        demo_tel = page.evaluate("() => window.__JIANGNAN_CAPTURE__.getTelemetry()")

        # 固定种子随机岛
        page.evaluate(
            """() => {
              const b = window.__JIANGNAN_CAPTURE__;
              b.loadIsland('random', 20261206);
              for (let i = 0; i < 10; i++) b.step(0.05);
            }"""
        )
        rand_path = shots_dir / f"B1_random_overview{suffix}.png"
        page.screenshot(path=str(rand_path))
        rand_tel = page.evaluate("() => window.__JIANGNAN_CAPTURE__.getTelemetry()")

        telemetry = {
            "normal_render_hash": normal_hash,
            "capture_render_hash": demo_tel.get("renderParamsHash", ""),
            "hash_match": bool(normal_hash) and (normal_hash == demo_tel.get("renderParamsHash", "")),
            "demo": demo_tel,
            "random": rand_tel,
            "errors": errors,
            "webgl_warnings": warnings,
            "gpu": gpu_info,
            "os": f"{platform.system()} {platform.release()} ({platform.machine()})",
            "viewport": f"{viewport[0]}x{viewport[1]}",
        }
        browser.close()

    return telemetry


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", type=Path, required=True, help="输出目录（如 artifacts/gate/M0）")
    ap.add_argument("--port", type=int, default=4173)
    ap.add_argument("--width", type=int, default=1920)
    ap.add_argument("--height", type=int, default=1080)
    ap.add_argument("--verify-repeat", action="store_true", help="连续采样两次并校验 SSIM >= 0.995")
    ap.add_argument("--suite", choices=["baseline", "build_b0"], default="baseline")
    args = ap.parse_args()

    out_dir = args.out if args.out.is_absolute() else (ROOT / args.out)
    shots_dir = out_dir / "shots"
    shots_dir.mkdir(parents=True, exist_ok=True)

    srv = subprocess.Popen(
        ["npx", "vite", "preview", "--port", str(args.port), "--host", "127.0.0.1", "--strictPort"],
        cwd=ROOT,
        shell=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    time.sleep(2.2)
    base_url = f"http://127.0.0.1:{args.port}"

    try:
        if args.suite == "build_b0":
            result = run_b0_suite(base_url, out_dir, shots_dir, (args.width, args.height))
            (out_dir / "b0_summary.json").write_text(
                json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
            )
            print(json.dumps(result, ensure_ascii=False, indent=2))
            ok = (
                not result["errors"]
                and not result["webgl_warnings"]
                and (result["s1_regression_ssim"] is None or result["s1_regression_ssim"] >= 0.98)
            )
            return 0 if ok else 1

        tel1 = run_capture_session(base_url, shots_dir, (args.width, args.height), suffix="")
        result = {"run1": tel1}

        if args.verify_repeat:
            tel2 = run_capture_session(base_url, shots_dir, (args.width, args.height), suffix="_run2")
            ssim_demo = compute_ssim(
                shots_dir / "B1_build_overview.png",
                shots_dir / "B1_build_overview_run2.png",
            )
            ssim_rand = compute_ssim(
                shots_dir / "B1_random_overview.png",
                shots_dir / "B1_random_overview_run2.png",
            )
            result["repeat_check"] = {
                "ssim_demo": round(ssim_demo, 6),
                "ssim_random": round(ssim_rand, 6),
                "pass": ssim_demo >= 0.995 and ssim_rand >= 0.995,
            }
            # 清理第二轮临时图
            (shots_dir / "B1_build_overview_run2.png").unlink(missing_ok=True)
            (shots_dir / "B1_random_overview_run2.png").unlink(missing_ok=True)
    finally:
        srv.terminate()
        try:
            srv.wait(timeout=3)
        except Exception:
            srv.kill()

    (out_dir / "telemetry.json").write_text(
        json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8"
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))

    ok = (
        not tel1["errors"]
        and not tel1["webgl_warnings"]
        and tel1["hash_match"]
        and (not args.verify_repeat or result["repeat_check"]["pass"])
    )
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
