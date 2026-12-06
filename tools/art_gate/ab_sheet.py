"""
口袋江南 · 盲测 A/B 对比拼图生成器

把改前（old）与改后（new）的同机位截图拼成隐藏标签的盲测图（左 A / 右 B，每行独立随机翻转），
同时把真实归属写入 key JSON。独立 Critic 必须在不知道标签的前提下写缺陷排序与 A/B 胜负判决，
再揭晓答案，消除自评偏见（Self-Report Bias）。

用法：
  python tools/art_gate/ab_sheet.py <old_dir> <new_dir> <out_dir> [--seed 42]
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


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("old_dir", type=Path)
    ap.add_argument("new_dir", type=Path)
    ap.add_argument("out_dir", type=Path)
    ap.add_argument("--seed", type=int, default=20261206)
    args = ap.parse_args()

    old_files = {p.name: p for p in sorted(args.old_dir.glob("*.png"))}
    new_files = {p.name: p for p in sorted(args.new_dir.glob("*.png"))}
    common = sorted(set(old_files) & set(new_files))
    if not common:
        raise SystemExit("未找到同名 .png 截图，无法生成 A/B 盲测图。")

    rng = random.Random(args.seed)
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
    for idx, name, left, right, h in rows:
        draw.text((PAD, y + 8), f"Row {idx}  |  A", fill=(215, 228, 232))
        draw.text((PAD * 2 + TILE_W, y + 8), f"Row {idx}  |  B", fill=(215, 228, 232))
        y += HEADER
        canvas.paste(left, (PAD, y))
        canvas.paste(right, (PAD * 2 + TILE_W, y))
        y += h + PAD

    args.out_dir.mkdir(parents=True, exist_ok=True)
    sheet_path = args.out_dir / "ab_sheet.png"
    key_path = args.out_dir / "ab_key.json"
    canvas.save(sheet_path)
    key_path.write_text(json.dumps({"seed": args.seed, "rows": mapping}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"已生成盲测图：{sheet_path}（共 {len(rows)} 组，密钥已写入 {key_path}）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
