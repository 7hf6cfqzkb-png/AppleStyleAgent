"""Cut out images: remove solid backgrounds cleanly with anti-aliased edges.

Uses flood-fill from corners so only the *connected* background is removed —
internal areas of the same color (e.g. highlights inside the grape) are kept.
Soft alpha transition at edges avoids hard halos.
"""

from __future__ import annotations

import os
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter

PROJECT = Path(__file__).resolve().parent
ASSETS = PROJECT / "desktop" / "src" / "assets"


def _color_distance(c1: tuple, c2: tuple) -> float:
    """Euclidean distance in RGB space, normalized to 0..1."""
    dr = c1[0] - c2[0]
    dg = c1[1] - c2[1]
    db = c1[2] - c2[2]
    return (dr * dr + dg * dg + db * db) ** 0.5 / 441.67  # sqrt(3*255^2)


def remove_solid_background(
    src: Path,
    dst: Path,
    bg_color: tuple,
    tolerance: float = 0.08,
    feather: int = 1,
) -> None:
    """Remove a solid background color from `src`, save transparent PNG to `dst`.

    bg_color: the background RGB to remove (sampled from corners).
    tolerance: color distance within which a pixel is considered background (0..1).
    feather: edge smoothing radius (pixels).
    """
    img = Image.open(src).convert("RGBA")
    pixels = img.load()
    w, h = img.size

    # Flood-fill from the four corners: mark pixels within `tolerance` of
    # bg_color that are connected to a corner. This only removes the *external*
    # background — internal same-color regions stay opaque.
    visited = bytearray(w * h)  # 0 = unvisited, 1 = queued, 2 = background
    stack = []
    for corner in [(0, 0), (w - 1, 0), (0, h - 1), (w - 1, h - 1)]:
        if visited[corner[1] * w + corner[0]] == 0:
            stack.append(corner)

    # Iterative flood fill (scanline-style stack to avoid deep recursion)
    while stack:
        x, y = stack.pop()
        idx = y * w + x
        if visited[idx] == 2:
            continue
        if visited[idx] == 1:
            visited[idx] = 2
            continue
        r, g, b, _ = pixels[x, y]
        if _color_distance((r, g, b), bg_color) > tolerance:
            continue
        visited[idx] = 2
        if x > 0:
            stack.append((x - 1, y))
        if x < w - 1:
            stack.append((x + 1, y))
        if y > 0:
            stack.append((x, y - 1))
        if y < h - 1:
            stack.append((x, y + 1))

    # Build alpha channel: opaque by default, transparent where visited==2
    # with a soft feather at the boundary.
    alpha = Image.new("L", (w, h), 255)
    alpha_pixels = alpha.load()
    for i in range(w * h):
        if visited[i] == 2:
            alpha_pixels[i % w, i // w] = 0

    # Feather: blur the alpha slightly to anti-alias edges, then re-threshold
    # so background stays fully transparent but the boundary is smooth.
    if feather > 0:
        alpha = alpha.filter(ImageFilter.GaussianBlur(radius=feather))
        # After blur, pixels that were fully background stay 0; boundary pixels
        # get intermediate values — exactly the soft edge we want.

    img.putalpha(alpha)

    # Crop to the opaque subject's bounding box (remove empty borders)
    bbox = img.getbbox()
    if bbox:
        img = img.crop(bbox)

    dst.parent.mkdir(parents=True, exist_ok=True)
    img.save(dst, "PNG")
    print(f"Saved: {dst} ({img.size[0]}x{img.size[1]}, transparent)")


def main() -> int:
    base = PROJECT

    # 1. Grape icon — cut from 图标.jpg (white background)
    remove_solid_background(
        src=base / "图标.jpg",
        dst=ASSETS / "logo.png",
        bg_color=(255, 255, 255),
        tolerance=0.05,
        feather=1,
    )

    # Also regenerate all the Tauri icons + .ico from the clean cutout
    print("\nRegenerating Tauri icons from clean cutout...")
    _regenerate_tauri_icons(ASSETS / "logo.png")

    # 2. Company logo — white background, blue text
    remove_solid_background(
        src=base / "公司logo-白底蓝字.jpg",
        dst=ASSETS / "company-logo-light.png",
        bg_color=(255, 255, 255),
        tolerance=0.04,
        feather=1,
    )

    # 3. Company logo — dark navy background, white text
    remove_solid_background(
        src=base / "公司logo-深色的底白字.jpg",
        dst=ASSETS / "company-logo-dark.png",
        bg_color=(19, 28, 61),
        tolerance=0.10,
        feather=1,
    )

    return 0


def _regenerate_tauri_icons(source_png: Path) -> None:
    """Regenerate all Tauri icon sizes + .ico from the clean cutout."""
    import shutil

    img = Image.open(source_png).convert("RGBA")
    w, h = img.size
    s = min(w, h)
    left = (w - s) // 2
    top = (h - s) // 2
    img = img.crop((left, top, left + s, top + s))

    icons_dir = PROJECT / "desktop" / "src-tauri" / "icons"
    icons_dir.mkdir(parents=True, exist_ok=True)

    # Source icon
    icon_png = img.resize((1024, 1024), Image.LANCZOS)
    icon_png.save(icons_dir / "icon.png", "PNG")

    # Platform icons
    sizes = {
        "32x32.png": 32,
        "64x64.png": 64,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "Square30x30Logo.png": 30,
        "Square44x44Logo.png": 44,
        "Square71x71Logo.png": 71,
        "Square89x89Logo.png": 89,
        "Square107x107Logo.png": 107,
        "Square142x142Logo.png": 142,
        "Square150x150Logo.png": 150,
        "Square284x284Logo.png": 284,
        "Square310x310Logo.png": 310,
        "StoreLogo.png": 100,
    }
    for fname, size in sizes.items():
        resized = img.resize((size, size), Image.LANCZOS)
        resized.save(icons_dir / fname, "PNG")

    # Windows .ico (multi-res)
    ico_sizes = [16, 32, 48, 64, 128, 256]
    ico_frames = [img.resize((s, s), Image.LANCZOS) for s in ico_sizes]
    ico_path = icons_dir / "icon.ico"
    ico_frames[0].save(
        ico_path,
        format="ICO",
        sizes=[(s, s) for s in ico_sizes],
        append_images=ico_frames[1:],
    )

    # Copy .ico to project root for PyInstaller
    shutil.copy2(ico_path, PROJECT / "icon.ico")

    # Update app-icon.png (Tauri source)
    img.resize((1024, 1024), Image.LANCZOS).save(
        PROJECT / "desktop" / "app-icon.png", "PNG"
    )

    # Frontend favicon
    img.resize((64, 64), Image.LANCZOS).save(
        PROJECT / "desktop" / "public" / "favicon.png", "PNG"
    )
    img.resize((64, 64), Image.LANCZOS).save(
        PROJECT / "desktop" / "public" / "favicon.ico", format="ICO", sizes=[(64, 64)]
    )

    print(f"  Regenerated {len(sizes) + 2} icon files + favicon")


if __name__ == "__main__":
    raise SystemExit(main())
