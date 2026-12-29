#!/usr/bin/env python3
"""Generate the raster app icons from the same shapes as icon.svg.

Requires Pillow (only needed if you want to regenerate the committed icons):
    python3 scripts/generate-icons.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "public" / "icons"
OUT.mkdir(parents=True, exist_ok=True)

S = 4  # supersampling factor
BASE = 512
N = BASE * S


def px(*values):
    return [round(v * S) for v in values]


def draw_icon():
    gradient = ImageOps.colorize(
        Image.linear_gradient("L").resize((N, N)),
        black="#356f4b",
        white="#1d472f",
    ).convert("RGBA")

    overlay = Image.new("RGBA", (N, N), (0, 0, 0, 0))
    od = ImageDraw.Draw(overlay)
    od.ellipse(px(304, -62, 568, 202), fill=(255, 255, 255, 14))
    img = Image.alpha_composite(gradient, overlay)
    d = ImageDraw.Draw(img, "RGBA")

    # Ground shadow
    d.ellipse(px(144, 406, 368, 454), fill=(23, 58, 38, 140))

    # Leaf
    leaf = [(330, 158), (352, 132), (390, 108), (450, 98), (438, 128), (416, 148), (386, 166), (348, 172)]
    d.polygon([(x * S, y * S) for x, y in leaf], fill="#a9c88f")
    d.line(px(332, 156, 410, 124), fill=(53, 111, 75, 115), width=5 * S)

    # Jar
    d.rounded_rectangle(px(156, 190, 356, 420), radius=48 * S, fill="#f8f2e1")
    d.rounded_rectangle(px(176, 144, 336, 212), radius=31 * S, fill="#efe6d0")
    d.rounded_rectangle(px(176, 188, 336, 198), radius=5 * S, fill="#e5dbc3")
    d.rounded_rectangle(px(170, 248, 179, 344), radius=4.5 * S, fill=(255, 255, 255, 115))

    # Barcode label
    bars = [
        (199, 8),
        (210, 4),
        (217, 8),
        (228, 8),
        (239, 4),
        (246, 8),
        (257, 4),
        (264, 4),
        (271, 8),
        (282, 4),
        (289, 8),
        (300, 8),
        (311, 4),
    ]
    for x, w in bars:
        d.rounded_rectangle(px(x, 291, x + w, 339), radius=2 * S, fill="#283b2b")
    d.rounded_rectangle(px(199, 352, 315, 358), radius=3 * S, fill=(40, 59, 43, 140))

    return img.resize((BASE, BASE), Image.Resampling.LANCZOS)


def save(img, size, name):
    resized = img.resize((size, size), Image.Resampling.LANCZOS)
    resized.save(OUT / name, "PNG", optimize=True)
    print(f"Wrote public/icons/{name} ({size}x{size})")


def main():
    icon = draw_icon().convert("RGB")
    save(icon, 512, "icon-512.png")
    save(icon, 192, "icon-192.png")
    save(icon, 180, "apple-touch-icon.png")
    save(icon, 32, "icon-32.png")


if __name__ == "__main__":
    main()
