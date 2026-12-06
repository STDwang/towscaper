"""
口袋江南 · 盲测 A/B 对比 & G4 参考图对照拼图生成器

模式 1（默认盲测 A/B）：
  python tools/art_gate/ab_sheet.py <old_dir> <new_dir> <out_dir> [--seed 20261206]

模式 2（G4 参考图对照：左=参考图 | 右=本轮渲染 | 下=上一轮渲染）：
  python tools/art_gate/ab_sheet.py --refs-spec tools/art_gate/spec.json --new <new_dir> [--old <old_dir>] --out <out_dir>
"""
from __future__ import annotations

import argparse
import json
import random
from pathlib import Path

from PIL import Image, ImageDraw

TILE_W = 640
PAD = 18
HEADER = 36


def resize_w(img: Image.Image, target_w: int) -> Image.Image:
    w, h = img.size
    if w == target_w:
        return img
    return img.resize((target_w, round(h * target_w / w)), Image.LANCZOS)


def run_blind_ab(old_dir: Path, new_dir: Path, out_dir: Path, seed: int) -> int:
    old_files = {p.name: p for p in sorted(old_dir.glob("*.png"))}
    new_files = {p.name: p for p in sorted(new_dir.glob("*.png"))}
    common = sorted(set(old_files) & set(new_files))
    if not common:
        raise SystemExit("未找到同名 .png 截图，无法生成 A/B 盲测图。")

    rng = random.Random(seed)
    rows = []
    mapping = {}

    for idx, name in enumerate(common, 1):
        im_old = resize_w(Image.open(old_files[name]).convert("RGB"), TILE_W)
        im_new = resize_w(Image.open(new_files[name]).convert("RGB"), TILE_W)
        h = max(im_old.height, im_new.height)
        flip = rng.choice([True, False])
        left, right = (im_new, im_old) if flip else (im_old, im_new)
        mapping[f"Row {idx} ({name})"] = {
            "A": "NEW" if flip else "OLD",
            "B": "OLD" if flip else "NEW",
        }
        rows.append((idx, name, left, right, h))

    total_w = PAD * 3 + TILE_W * 2
    total_h = PAD + sum(HEADER + h + PAD for _, _, _, _, h in rows)
    canvas = Image.new("RGB", (total_w, total_h), (18, 26, 32))
    draw = ImageDraw.Draw(canvas)

    y = PAD
    for idx, _, left, right, h in rows:
        draw.text((PAD, y + 8), f"Row {idx}  |  A", fill=(215, 228, 232))
        draw.text((PAD * 2 + TILE_W, y + 8), f"Row {idx}  |  B", fill=(215, 228, 232))
        y += HEADER
        canvas.paste(left, (PAD, y))
        canvas.paste(right, (PAD * 2 + TILE_W, y))
        y += h + PAD

    out_dir.mkdir(parents=True, exist_ok=True)
    sheet_path = out_dir / "ab_sheet.png"
    key_path = out_dir / "ab_key.json"
    canvas.save(sheet_path)
    key_path.write_text(
        json.dumps({"seed": seed, "rows": mapping}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    print(f"已生成盲测图：{sheet_path}（共 {len(rows)} 组，密钥已写入 {key_path}）")
    return 0


def run_ref_compare(spec_path: Path, new_dir: Path, old_dir: Path | None, out_dir: Path) -> int:
    sp = spec_path.resolve()
    spec = json.loads(sp.read_text(encoding="utf-8"))
    refs_dir = sp.parents[2] / "docs" / "refs"
    out_dir.mkdir(parents=True, exist_ok=True)

    generated = []
    for shot_id, sc in spec.get("shots", {}).items():
        new_shot = new_dir / f"{shot_id}.png"
        if not new_shot.exists():
            continue
        ref_names = sc.get("refs", [])
        if not ref_names:
            continue
        ref_path = refs_dir / ref_names[0]
        if not ref_path.exists():
            continue

        im_ref = resize_w(Image.open(ref_path).convert("RGB"), TILE_W)
        im_new = resize_w(Image.open(new_shot).convert("RGB"), TILE_W)
        old_shot = (old_dir / f"{shot_id}.png") if old_dir else None
        im_old = resize_w(Image.open(old_shot).convert("RGB"), TILE_W) if (old_shot and old_shot.exists()) else None

        top_h = max(im_ref.height, im_new.height)
        total_w = PAD * 3 + TILE_W * 2
        total_h = PAD + HEADER + top_h + PAD + ((HEADER + im_old.height + PAD) if im_old else 0)
        canvas = Image.new("RGB", (total_w, total_h), (18, 26, 32))
        draw = ImageDraw.Draw(canvas)

        y = PAD
        draw.text((PAD, y + 8), f"REF | {ref_names[0]}", fill=(215, 228, 232))
        draw.text((PAD * 2 + TILE_W, y + 8), f"NEW | {shot_id}.png", fill=(215, 228, 232))
        y += HEADER
        canvas.paste(im_ref, (PAD, y))
        canvas.paste(im_new, (PAD * 2 + TILE_W, y))
        y += top_h + PAD

        if im_old:
            draw.text((PAD * 2 + TILE_W, y + 8), f"PREV | {shot_id}.png", fill=(180, 198, 204))
            y += HEADER
            canvas.paste(im_old, (PAD * 2 + TILE_W, y))

        out_path = out_dir / f"compare_{shot_id}.png"
        canvas.save(out_path)
        generated.append(str(out_path))

    print(f"已生成 G4 参考图对照拼图 {len(generated)} 张：{generated}")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("positional", nargs="*", help="盲测模式参数：old_dir new_dir out_dir")
    ap.add_argument("--seed", type=int, default=20261206)
    ap.add_argument("--refs-spec", type=Path, default=None, help="G4 参考图对照模式：spec.json 路径")
    ap.add_argument("--new", dest="new_dir", type=Path, default=None)
    ap.add_argument("--old", dest="old_dir", type=Path, default=None)
    ap.add_argument("--out", dest="out_dir", type=Path, default=None)
    args = ap.parse_args()

    if args.refs_spec:
        if not args.new_dir or not args.out_dir:
            raise SystemExit("G4 对照模式需要同时传入 --refs-spec、--new 与 --out。")
        return run_ref_compare(args.refs_spec, args.new_dir, args.old_dir, args.out_dir)

    if len(args.positional) != 3:
        raise SystemExit("盲测模式用法：ab_sheet.py <old_dir> <new_dir> <out_dir>")
    return run_blind_ab(Path(args.positional[0]), Path(args.positional[1]), Path(args.positional[2]), args.seed)


if __name__ == "__main__":
    raise SystemExit(main())
