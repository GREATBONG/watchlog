"""Draws the Watchlog app icons (PNG + SVG). Run: python dev/make-icons.py"""
from pathlib import Path
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "watchlog" / "icons"
OUT.mkdir(parents=True, exist_ok=True)
TOP, BOTTOM = (237, 190, 144), (180, 104, 62)
S = 2048  # draw big, then shrink for smooth edges


def gradient(size):
    img = Image.new("RGB", (size, size))
    px = img.load()
    for y in range(size):
        for x in range(size):
            t = (x + y) / (2 * (size - 1))
            px[x, y] = tuple(round(a + (b - a) * t) for a, b in zip(TOP, BOTTOM))
    return img


def glyph(draw, scale, cx=0.0, cy=0.0):
    """Play triangle plus a 'resume' bar, in a 64-unit design space."""
    def p(x, y):
        return ((x + cx) * scale, (y + cy) * scale)
    draw.polygon([p(26, 18.5), p(26, 40), p(44, 29.25)], fill=(255, 255, 255, 255))
    r = 2.25 * scale
    draw.rounded_rectangle([*p(17, 46), *p(47, 50.5)], radius=r, fill=(255, 255, 255, 90))
    draw.rounded_rectangle([*p(17, 46), *p(35, 50.5)], radius=r, fill=(255, 255, 255, 255))


def make(size, rounded=True, glyph_scale=1.0):
    base = gradient(256).resize((S, S), Image.BICUBIC).convert("RGBA")
    layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    unit = S / 64 * glyph_scale
    offset = (64 - 64 * glyph_scale) / 2 / glyph_scale
    glyph(d, unit, offset, offset)
    img = Image.alpha_composite(base, layer)
    if rounded:
        mask = Image.new("L", (S, S), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, S - 1, S - 1], radius=S * 15 / 64, fill=255)
        img.putalpha(mask)
    return img.resize((size, size), Image.LANCZOS)


make(512).save(OUT / "icon-512.png")
make(192).save(OUT / "icon-192.png")
make(180, rounded=False).save(OUT / "apple-touch-icon.png")
make(512, rounded=False, glyph_scale=0.78).save(OUT / "icon-maskable-512.png")

(OUT / "icon.svg").write_text("""<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#EDBE90"/><stop offset="1" stop-color="#B4683E"/></linearGradient></defs>
  <rect width="64" height="64" rx="15" fill="url(#g)"/>
  <path d="M26 18.5v21.5l18-10.75z" fill="#fff"/>
  <rect x="17" y="46" width="30" height="4.5" rx="2.25" fill="#fff" fill-opacity=".35"/>
  <rect x="17" y="46" width="18" height="4.5" rx="2.25" fill="#fff"/>
</svg>
""", encoding="utf8")
print("icons written to", OUT)
