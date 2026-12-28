"""Generates the Tauri bundle and PWA icons from scripts/app-icon.png."""

from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
SRC = Path(__file__).resolve().parent / "app-icon.png"
TAURI_OUT = ROOT / "src-tauri" / "icons"
PUBLIC_OUT = ROOT / "public"


def main() -> None:
    if not SRC.exists():
        raise FileNotFoundError(f"Master icon not found: {SRC}")

    TAURI_OUT.mkdir(parents=True, exist_ok=True)
    PUBLIC_OUT.mkdir(parents=True, exist_ok=True)

    icon = Image.open(SRC).convert("RGBA")

    tauri_sizes = {
        "32x32.png": 32,
        "128x128.png": 128,
        "128x128@2x.png": 256,
        "icon.png": 512,
        "Square150x150Logo.png": 150,
    }
    for name, size in tauri_sizes.items():
        icon.resize((size, size), Image.LANCZOS).save(TAURI_OUT / name, optimize=True)

    icon.save(TAURI_OUT / "icon.ico", sizes=[(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
    try:
        icon.save(TAURI_OUT / "icon.icns", sizes=[(16, 16), (32, 32), (64, 64), (128, 128), (256, 256), (512, 512)])
    except ValueError:
        pass

    for name, size in {"icon-192.png": 192, "icon-512.png": 512}.items():
        icon.resize((size, size), Image.LANCZOS).save(PUBLIC_OUT / name, optimize=True)


if __name__ == "__main__":
    main()
