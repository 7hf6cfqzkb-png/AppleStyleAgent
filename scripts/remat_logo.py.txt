"""Re-mat the company logo JPGs into transparent PNGs.

The source JPGs sit on a solid background (light: white; dark: deep navy).
We compute per-pixel alpha from the color distance to that background so
the text is kept fully opaque and edge anti-aliasing gets a smooth alpha
ramp. Replaces desktop/public/company-logo-{light,dark}.png.
"""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent


def mat(src: Path, out: Path, bg, t_lo: float, t_hi: float) -> None:
    img = Image.open(src).convert("RGB")
    w, h = img.size
    px = img.load()
    res = Image.new("RGBA", (w, h))
    op = res.load()
    for y in range(h):
        for x in range(w):
            r, g, b = px[x, y]
            d = ((r - bg[0]) ** 2 + (g - bg[1]) ** 2 + (b - bg[2]) ** 2) ** 0.5
            a = max(0.0, min(1.0, (d - t_lo) / (t_hi - t_lo)))
            op[x, y] = (r, g, b, int(a * 255))
    res.save(out)
    print(f"[saved] {out} {w}x{h}")


# Light: white background, blue text -> transparent bg, blue text.
mat(ROOT / "公司logo-白底蓝字.jpg",
    ROOT / "desktop" / "public" / "company-logo-light.png",
    (255, 255, 255), 30, 120)

# Dark: deep-navy background, white text -> transparent bg, white text.
dimg = Image.open(ROOT / "公司logo-深色的底白字.jpg").convert("RGB")
w, h = dimg.size
corners = [dimg.getpixel((0, 0)), dimg.getpixel((w - 1, 0)),
           dimg.getpixel((0, h - 1)), dimg.getpixel((w - 1, h - 1))]
bg = tuple(sum(c[i] for c in corners) // 4 for i in range(3))
print(f"[dark bg] {bg}")
mat(ROOT / "公司logo-深色的底白字.jpg",
    ROOT / "desktop" / "public" / "company-logo-dark.png",
    bg, 40, 140)
