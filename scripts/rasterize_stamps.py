"""Rasterize stamp SVGs with the same Inter font the app ships.

Usage:
  python scripts/rasterize_stamps.py measure <spec.json> <out.json>
  python scripts/rasterize_stamps.py rasterize <jobs.json>

Browser text rasterisation goes through the locally installed Chrome/Edge so
SVG <text> uses Inter's real metrics and 4x device pixels.
"""

from __future__ import annotations

import base64
import json
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
FONT = ROOT / "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"
BROWSERS = [
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]
SCALE = 4
FONT_STACK = '"Inter Variable", Inter, "Segoe UI", Arial, sans-serif'


def _font_css() -> str:
    encoded = base64.b64encode(FONT.read_bytes()).decode("ascii")
    return (
        "@font-face{font-family:'Inter Variable';font-style:normal;font-weight:100 900;"
        f"src:url(data:font/woff2;base64,{encoded}) format('woff2');}}"
    )


def _launch(playwright):
    for executable in BROWSERS:
        if Path(executable).exists():
            return playwright.chromium.launch(executable_path=executable, headless=True)
    raise RuntimeError("No local Chromium browser (Chrome or Edge) found")


def _open_page(playwright, scale: int):
    browser = _launch(playwright)
    context = browser.new_context(device_scale_factor=scale, viewport={"width": 1600, "height": 1200})
    page = context.new_page()
    page.set_content(
        "<!doctype html><html><head><style>"
        + _font_css()
        + "html,body{margin:0;padding:0;background:transparent;}"
        + "</style></head><body><div id='root'></div></body></html>"
    )
    page.evaluate("() => document.fonts.load('600 14px \"Inter Variable\"')")
    page.evaluate("() => document.fonts.ready.then(() => true)")
    return browser, page


def measure(spec_path: Path, out_path: Path) -> None:
    specs = json.loads(spec_path.read_text(encoding="utf-8"))
    with sync_playwright() as playwright:
        browser, page = _open_page(playwright, 1)
        try:
            results = page.evaluate(
                """(specs) => {
                    const out = {};
                    for (const spec of specs) {
                      const widths = {};
                      for (const size of spec.sizes) {
                        const span = document.createElement('span');
                        span.textContent = spec.text;
                        span.style.cssText = [
                          'position:absolute', 'left:0', 'top:0', 'visibility:hidden',
                          'white-space:pre', `font-family:${spec.stack}`,
                          `font-weight:${spec.weight}`, `font-size:${size}px`,
                          `letter-spacing:${spec.trackingEm * size}px`,
                          `font-variant-numeric:${spec.tabular ? 'tabular-nums' : 'normal'}`,
                        ].join(';');
                        document.body.appendChild(span);
                        widths[String(size)] = span.getBoundingClientRect().width;
                        span.remove();
                      }
                      out[spec.key] = widths;
                    }
                    return out;
                }""",
                [
                    {
                        "key": spec["key"],
                        "text": spec["text"],
                        "weight": spec["weight"],
                        "sizes": spec["sizes"],
                        "trackingEm": spec["trackingEm"],
                        "tabular": spec.get("tabular", False),
                        "stack": FONT_STACK,
                    }
                    for spec in specs
                ],
            )
        finally:
            browser.close()
    out_path.write_text(json.dumps(results, indent=2), encoding="utf-8")


def rasterize(jobs_path: Path) -> None:
    jobs = json.loads(jobs_path.read_text(encoding="utf-8"))
    styles = (
        _font_css()
        + "html,body{margin:0;padding:0;background:transparent;}"
        + "#board{display:flex;flex-wrap:wrap;align-items:flex-start;gap:16px;padding:16px;width:1500px;}"
        + ".stamp{flex:none;background:transparent;line-height:0;}"
        + ".stamp svg{display:block;}"
    )
    cards = "".join(
        f'<div class="stamp" data-index="{index}" style="width:{job["width"]}px;height:{job["height"]}px">'
        f'{job["svg"]}</div>'
        for index, job in enumerate(jobs)
    )
    with sync_playwright() as playwright:
        browser, page = _open_page(playwright, SCALE)
        try:
            page.set_content(
                "<!doctype html><html><head><style>"
                + styles
                + "</style></head><body><div id='board'>"
                + cards
                + "</div></body></html>"
            )
            page.evaluate("() => document.fonts.ready.then(() => true)")
            errors = []
            for index, job in enumerate(jobs):
                width_px = job["width"] * SCALE
                height_px = job["height"] * SCALE
                target = ROOT / "public" / "assets" / "stamps" / job["slug"] / f'{job["id"]}.png'
                target.parent.mkdir(parents=True, exist_ok=True)
                page.locator(f'[data-index="{index}"]').screenshot(path=str(target), omit_background=True)
                with Image.open(target) as image:
                    if image.mode != "RGBA":
                        errors.append(f'{job["id"]}: expected RGBA, got {image.mode}')
                        continue
                    if image.size != (width_px, height_px):
                        errors.append(f'{job["id"]}: expected {width_px}x{height_px}, got {image.size}')
                        continue
                    alpha = image.getchannel("A")
                    bbox = alpha.getbbox()
                    if bbox is None:
                        errors.append(f'{job["id"]}: empty transparent PNG')
                        continue
                    clear = 4 * SCALE
                    if bbox[0] < clear or bbox[1] < clear or bbox[2] > width_px - clear or bbox[3] > height_px - clear:
                        errors.append(f'{job["id"]}: artwork violates 4px clear margin, alpha bbox {bbox}')
                        continue
                    if image.getpixel((0, 0))[3] != 0:
                        errors.append(f'{job["id"]}: top-left pixel is not transparent')
                        continue
                    image.save(target, optimize=True)
            if errors:
                raise SystemExit("Rasterisation failed:\n  " + "\n  ".join(errors))
        finally:
            browser.close()


def main() -> None:
    if len(sys.argv) != 4 and len(sys.argv) != 3:
        raise SystemExit(__doc__)
    mode = sys.argv[1]
    if mode == "measure":
        measure(Path(sys.argv[2]), Path(sys.argv[3]))
    elif mode == "rasterize":
        rasterize(Path(sys.argv[2]))
    else:
        raise SystemExit(__doc__)


if __name__ == "__main__":
    main()
