"""
口袋江南 · 美术量化门禁（Gate, not Proof）

只依赖 Pillow + numpy。量化指标是底线门禁，用于拦截「明显翻车」（过曝、死黑、荧光塑料、无雾、无点睛、画面静止），
绝不单独作为「好看」的证明；最终审美结论须结合 ab_sheet.py 与独立 Critic 盲测。

用法：
  python tools/art_gate/measure.py img1.png [img2.png ...]                 # 逐图输出指标 JSON
  python tools/art_gate/measure.py --baseline docs/refs/r0[1-9]*.jpg       # 统计参考图基线区间
  python tools/art_gate/measure.py --gate tools/art_gate/spec.json <profile|shot_id> shot.png
  python tools/art_gate/measure.py --verify-refs tools/art_gate/spec.json  # 对 spec.json 配对参考图逐镜头校验
  python tools/art_gate/measure.py --motion frame_t0.png frame_t1.png      # 两帧动态占比
  python tools/art_gate/measure.py --ssim img_a.png img_b.png              # 结构相似度（SSIM）
  python tools/art_gate/measure.py --diff on.png off.png                   # 意象开关差异像素占比
"""
from __future__ import annotations

import glob
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image

ANALYSIS_LONG_EDGE = 640  # 统一缩放到长边 640，保证桌面 1080p 与手机 9:16 可比


def load_rgb(path: str) -> np.ndarray:
    img = Image.open(path).convert("RGB")
    w, h = img.size
    s = ANALYSIS_LONG_EDGE / max(w, h)
    if s < 1:
        img = img.resize((round(w * s), round(h * s)), Image.LANCZOS)
    return np.asarray(img).astype(np.float32) / 255.0


def srgb_to_linear(c: np.ndarray) -> np.ndarray:
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def rgb_to_lab(rgb: np.ndarray) -> np.ndarray:
    """sRGB(0..1) -> CIELAB(D65)"""
    lin = srgb_to_linear(rgb)
    m = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]])
    xyz = lin @ m.T
    xyz /= np.array([0.95047, 1.0, 1.08883])
    f = np.where(xyz > 0.008856, np.cbrt(xyz), 7.787 * xyz + 16 / 116)
    L = 116 * f[..., 1] - 16
    a = 500 * (f[..., 0] - f[..., 1])
    b = 200 * (f[..., 1] - f[..., 2])
    return np.stack([L, a, b], axis=-1)


def rgb_to_hsv(rgb: np.ndarray):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx = rgb.max(-1)
    mn = rgb.min(-1)
    d = mx - mn + 1e-6
    h = np.where(mx == r, ((g - b) / d) % 6, np.where(mx == g, (b - r) / d + 2, (r - g) / d + 4)) * 60
    s = np.where(mx > 1e-6, (mx - mn) / (mx + 1e-6), 0)
    return h, s, mx


def box_min(x: np.ndarray, k: int) -> np.ndarray:
    """k×k 最小值滤波（暗通道雾感先验），纯 numpy 实现"""
    pad = k // 2
    p = np.pad(x, pad, mode="edge")
    out = np.full_like(x, 1.0)
    for dy in range(k):
        for dx in range(k):
            out = np.minimum(out, p[dy : dy + x.shape[0], dx : dx + x.shape[1]])
    return out


def tile_std(lum: np.ndarray, t: int = 8) -> np.ndarray:
    h, w = lum.shape
    h2, w2 = h // t * t, w // t * t
    tiles = lum[:h2, :w2].reshape(h2 // t, t, w2 // t, t)
    return tiles.std(axis=(1, 3))


def kmeans_lab(lab: np.ndarray, k: int = 6, iters: int = 12, seed: int = 7):
    px = lab.reshape(-1, 3)
    rng = np.random.default_rng(seed)
    sample = px[rng.choice(len(px), size=min(20000, len(px)), replace=False)]
    cent = sample[rng.choice(len(sample), size=k, replace=False)]
    for _ in range(iters):
        d = ((sample[:, None, :] - cent[None]) ** 2).sum(-1)
        lab_idx = d.argmin(1)
        for j in range(k):
            sel = sample[lab_idx == j]
            if len(sel):
                cent[j] = sel.mean(0)
    d = ((sample[:, None, :] - cent[None]) ** 2).sum(-1)
    share = np.bincount(d.argmin(1), minlength=k) / len(sample)
    order = np.argsort(-share)
    return cent[order], share[order]


def hex_to_lab(hx: str) -> np.ndarray:
    hx = hx.lstrip("#")
    rgb = np.array([int(hx[i : i + 2], 16) for i in (0, 2, 4)], dtype=np.float32) / 255
    return rgb_to_lab(rgb[None, None])[0, 0]


def measure(path: str, palette: list[str] | None = None) -> dict:
    rgb = load_rgb(path)
    lum = rgb @ np.array([0.2126, 0.7152, 0.0722])
    h, s, v = rgb_to_hsv(rgb)
    lab = rgb_to_lab(rgb)

    # 1) 影调：亮度分位、高光裁切、暗部死黑
    p5, p50, p95 = np.percentile(lum, [5, 50, 95])

    # 2) 色彩克制：平均饱和度、荧光溢出色占比
    neon = ((s > 0.82) & (v > 0.82)).mean()

    # 3) 点睛色细分：梅红（冷粉红/朱砂）+ 灯火暖光（琥珀/暖橙）
    plum_mask = ((h >= 325) | (h <= 18)) & (s > 0.25) & (v > 0.20) & (v < 0.92)
    lantern_mask = (h > 18) & (h <= 52) & (s > 0.35) & (v > 0.35)
    accent_mask = plum_mask | lantern_mask

    # 4) 暗部青冷度（避免死黑脏棕）：取最暗 20% 像素计算 (G+B)/2 - R
    order = np.argsort(lum.ravel())
    n = max(1, len(order) // 5)
    flat = rgb.reshape(-1, 3)
    dark = flat[order[:n]]
    shadow_cool = float(np.mean((dark[:, 1] + dark[:, 2]) / 2 - dark[:, 0]))

    # 5) 雾感：暗通道均值（越高越有空气朦胧感）
    dark_channel = box_min(rgb.min(-1), 9)
    haze = float(dark_channel.mean())

    # 6) 构图暗角感：中心 50% 亮度与四角 20% 亮度之差（电影框景氛围）
    hh, ww = lum.shape
    center_lum = float(lum[hh // 4 : (3 * hh) // 4, ww // 4 : (3 * ww) // 4].mean())
    corners = np.concatenate([
        lum[: hh // 5, : ww // 5].ravel(),
        lum[: hh // 5, -ww // 5 :].ravel(),
        lum[-hh // 5 :, : ww // 5].ravel(),
        lum[-hh // 5 :, -ww // 5 :].ravel(),
    ])
    vignette_drop = center_lum - float(corners.mean())

    # 7) 质感与留白平衡：局部纹理对比 & 死平块占比
    ts = tile_std(lum)
    detail = float(ts.mean())
    flat_pct = float((ts < 0.012).mean())

    cent, share = kmeans_lab(lab)
    result = {
        "file": Path(path).name,
        "lum_p5": round(float(p5), 3),
        "lum_p50": round(float(p50), 3),
        "lum_p95": round(float(p95), 3),
        "clip_hi_pct": round(float((lum > 0.98).mean()) * 100, 2),
        "crush_pct": round(float((lum < 0.02).mean()) * 100, 2),
        "sat_mean": round(float(s.mean()), 3),
        "neon_pct": round(float(neon) * 100, 2),
        "plum_pct": round(float(plum_mask.mean()) * 100, 2),
        "lantern_pct": round(float(lantern_mask.mean()) * 100, 2),
        "accent_pct": round(float(accent_mask.mean()) * 100, 2),
        "shadow_cool": round(shadow_cool, 3),
        "haze": round(haze, 3),
        "vignette_drop": round(vignette_drop, 3),
        "detail": round(detail, 4),
        "flat_pct": round(flat_pct * 100, 1),
        "dominant_lab": [[round(float(x), 1) for x in c] for c in cent[:4]],
        "dominant_share": [round(float(x), 3) for x in share[:4]],
    }
    if palette:
        pal = np.array([hex_to_lab(p) for p in palette])
        de = np.sqrt(((cent[:, None, :] - pal[None]) ** 2).sum(-1)).min(1)  # ΔE76
        result["palette_de"] = round(float((de * share).sum()), 2)
    return result


def motion(a: str, b: str) -> dict:
    x = load_rgb(a) @ np.array([0.2126, 0.7152, 0.0722])
    y = load_rgb(b) @ np.array([0.2126, 0.7152, 0.0722])
    diff = np.abs(x - y)
    return {
        "motion_pct": round(float((diff > 0.025).mean()) * 100, 2),
        "mean_delta": round(float(diff.mean()), 4),
    }


def ssim(a: str, b: str) -> dict:
    im_a = Image.open(a).convert("L")
    im_b = Image.open(b).convert("L")
    if im_b.size != im_a.size:
        im_b = im_b.resize(im_a.size, Image.LANCZOS)
    x = np.asarray(im_a, dtype=np.float64) / 255.0
    y = np.asarray(im_b, dtype=np.float64) / 255.0
    h, w = x.shape
    h2, w2 = h // 8 * 8, w // 8 * 8
    tx = x[:h2, :w2].reshape(h2 // 8, 8, w2 // 8, 8)
    ty = y[:h2, :w2].reshape(h2 // 8, 8, w2 // 8, 8)
    mu_x, mu_y = tx.mean(axis=(1, 3)), ty.mean(axis=(1, 3))
    var_x, var_y = tx.var(axis=(1, 3)), ty.var(axis=(1, 3))
    cov = ((tx - mu_x[:, None, :, None]) * (ty - mu_y[:, None, :, None])).mean(axis=(1, 3))
    c1, c2 = 0.01 ** 2, 0.03 ** 2
    val = float((((2 * mu_x * mu_y + c1) * (2 * cov + c2)) / ((mu_x ** 2 + mu_y ** 2 + c1) * (var_x + var_y + c2))).mean())
    return {"ssim": round(val, 6)}


def imagery_diff(on_path: str, off_path: str, threshold: float = 0.02) -> dict:
    x = load_rgb(on_path)
    y = load_rgb(off_path)
    if x.shape != y.shape:
        raise ValueError(f"图像尺寸不一致: {x.shape} vs {y.shape}")
    delta = np.abs(x - y).max(axis=-1)
    return {
        "diff_pct": round(float((delta > threshold).mean()) * 100, 2),
        "mean_delta": round(float(delta.mean()), 4),
    }


def resolve_gates(spec: dict, target: str) -> tuple[dict, list[str] | None, str]:
    shots_cfg = spec.get("shots", {})
    if target in shots_cfg:
        sc = shots_cfg[target]
        prof_name = sc["profile"]
        prof = spec["profiles"][prof_name]
        merged = dict(prof["gates"])
        for k, v in sc.get("overrides", {}).items():
            merged[k] = v
        palette = prof.get("palette", spec.get("palette"))
        return merged, palette, f"{target}->{prof_name}"
    prof = spec["profiles"][target]
    palette = prof.get("palette", spec.get("palette"))
    return prof["gates"], palette, target


def gate(spec_path: str, target: str, shots: list[str]) -> int:
    spec = json.loads(Path(spec_path).read_text(encoding="utf-8"))
    gates, palette, label = resolve_gates(spec, target)
    worst = 0
    for shot in shots:
        m = measure(shot, palette)
        print(f"\n== [{label}] {m['file']}")
        for key, rule in gates.items():
            val = m.get(key)
            if val is None:
                continue
            lo, hi = rule.get("min", -1e9), rule.get("max", 1e9)
            level = rule.get("level", "FAIL")
            ok = lo <= val <= hi
            tag = "PASS" if ok else level
            if not ok:
                worst = max(worst, 2 if level == "FAIL" else 1)
            print(f"  [{tag:4}] {key:15} = {val:<8} 期望 [{lo}, {hi}]  {rule.get('why', '')}")
    print("\n门禁结论：", ["PASS", "WARN", "FAIL"][worst])
    return worst


def verify_refs(spec_path: str) -> int:
    sp = Path(spec_path).resolve()
    spec = json.loads(sp.read_text(encoding="utf-8"))
    refs_dir = sp.parents[2] / "docs" / "refs"
    worst = 0
    for shot_id, sc in spec.get("shots", {}).items():
        ref_files = [str(refs_dir / name) for name in sc.get("refs", [])]
        if ref_files:
            worst = max(worst, gate(spec_path, shot_id, ref_files))
    print("\n全部配对参考图校验总结论：", ["PASS", "WARN", "FAIL"][worst])
    return worst


def main(argv: list[str]) -> int:
    if not argv:
        print(__doc__)
        return 0
    expand = lambda xs: [p for x in xs for p in (sorted(glob.glob(x)) or [x])]
    if argv[0] == "--baseline":
        print(json.dumps(baseline(expand(argv[1:])), ensure_ascii=False, indent=2))
        return 0
    if argv[0] == "--gate":
        return gate(argv[1], argv[2], expand(argv[3:]))
    if argv[0] == "--verify-refs":
        return verify_refs(argv[1])
    if argv[0] == "--motion":
        print(json.dumps(motion(argv[1], argv[2]), ensure_ascii=False))
        return 0
    if argv[0] == "--ssim":
        print(json.dumps(ssim(argv[1], argv[2]), ensure_ascii=False))
        return 0
    if argv[0] == "--diff":
        print(json.dumps(imagery_diff(argv[1], argv[2]), ensure_ascii=False))
        return 0
    for p in expand(argv):
        print(json.dumps(measure(p), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
