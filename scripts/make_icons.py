"""Generates sharp Tauri bundle, Windows taskbar, and PWA icons from scripts/app-icon.png."""

import io
import struct
from pathlib import Path

from PIL import Image, ImageEnhance, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(__file__).resolve().parent / "app-icon.png"
TAURI_OUT = ROOT / "src-tauri" / "icons"
PUBLIC_OUT = ROOT / "public"

ICO_SIZES = (16, 20, 24, 30, 32, 36, 40, 48, 64, 96, 128, 256)


def render_size(master: Image.Image, size: int) -> Image.Image:
    """Downscale master to target size with RGB-only sharpening tuned for small taskbar icons."""
    img = master.copy()
    # Progressive halving avoids aliasing when shrinking 1024 -> 16..48
    while img.width // 2 >= size * 1.5:
        img = img.resize((img.width // 2, img.height // 2), Image.LANCZOS)
    img = img.resize((size, size), Image.LANCZOS)

    if size <= 64:
        r, g, b, a = img.split()
        rgb = Image.merge("RGB", (r, g, b))
        if size <= 24:
            rgb = rgb.filter(ImageFilter.UnsharpMask(radius=0.65, percent=145, threshold=2))
            rgb = ImageEnhance.Contrast(rgb).enhance(1.08)
        elif size <= 36:
            rgb = rgb.filter(ImageFilter.UnsharpMask(radius=0.75, percent=125, threshold=2))
            rgb = ImageEnhance.Contrast(rgb).enhance(1.05)
        elif size <= 48:
            rgb = rgb.filter(ImageFilter.UnsharpMask(radius=0.8, percent=100, threshold=2))
            rgb = ImageEnhance.Contrast(rgb).enhance(1.03)
        else:
            rgb = rgb.filter(ImageFilter.UnsharpMask(radius=0.9, percent=70, threshold=2))
        r2, g2, b2 = rgb.split()
        img = Image.merge("RGBA", (r2, g2, b2, a))
    elif size <= 128:
        r, g, b, a = img.split()
        rgb = Image.merge("RGB", (r, g, b)).filter(ImageFilter.UnsharpMask(radius=0.7, percent=45, threshold=3))
        r2, g2, b2 = rgb.split()
        img = Image.merge("RGBA", (r2, g2, b2, a))

    return img


def write_png_ico(out_path: Path, frames: list[Image.Image]) -> None:
    """Write a multi-resolution PNG-compressed ICO preserving each pre-sharpened frame verbatim."""
    blobs: list[bytes] = []
    for frame in frames:
        buf = io.BytesIO()
        frame.save(buf, format="PNG", optimize=True)
        blobs.append(buf.getvalue())

    count = len(frames)
    header = struct.pack("<HHH", 0, 1, count)
    offset = 6 + 16 * count
    entries: list[bytes] = []

    for frame, blob in zip(frames, blobs):
        w = frame.width if frame.width < 256 else 0
        h = frame.height if frame.height < 256 else 0
        entries.append(struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(blob), offset))
        offset += len(blob)

    out_path.write_bytes(header + b"".join(entries) + b"".join(blobs))


def main() -> None:
    if not SRC.exists():
        raise FileNotFoundError(f"Master icon not found: {SRC}")

    TAURI_OUT.mkdir(parents=True, exist_ok=True)
    PUBLIC_OUT.mkdir(parents=True, exist_ok=True)

    master = Image.open(SRC).convert("RGBA")

    tauri_sizes = {
        "32x32.png": 32,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "icon.png": 512,
        "Square150x150Logo.png": 150,
    }
    for name, size in tauri_sizes.items():
        render_size(master, size).save(TAURI_OUT / name, optimize=True)

    ico_frames = [render_size(master, s) for s in ICO_SIZES]
    write_png_ico(TAURI_OUT / "icon.ico", ico_frames)

    try:
        master.save(
            TAURI_OUT / "icon.icns",
            sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512)],
        )
    except ValueError:
        pass

    for name, size in {
        "favicon-32.png": 32,
        "icon-192.png": 192,
        "icon-512.png": 512,
    }.items():
        render_size(master, size).save(PUBLIC_OUT / name, optimize=True)


if __name__ == "__main__":
    main()
