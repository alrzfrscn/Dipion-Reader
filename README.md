<div align="center">
  <img src="public/icon.svg" alt="Dipion Reader" width="88" height="88" />
  <h1>Dipion Reader</h1>
  <p><strong>A precision glass studio for PDF, paper, and Markdown.</strong></p>
  <p>
    <a href="#features">Features</a> ·
    <a href="#install">Install</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#shortcuts">Shortcuts</a> ·
    <a href="#stack">Stack</a> ·
    <a href="README.fa.md"><strong>فارسی</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/version-1.0.0-0a84ff?style=flat-square" alt="Version 1.0.0" />
    <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20PWA-14161b?style=flat-square" alt="Platforms" />
    <img src="https://img.shields.io/badge/tauri-v2-24C8D8?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/react-19-61DAFB?style=flat-square" alt="React 19" />
    <img src="https://img.shields.io/badge/rust-1.88%2B-dea584?style=flat-square" alt="Rust 1.88+" />
    <img src="https://img.shields.io/badge/license-MIT-30d158?style=flat-square" alt="MIT License" />
  </p>
</div>

<p align="center">
  <img src="docs/screenshot.jpg" alt="Dipion Reader interface" width="100%" />
</p>
<p align="center">
  <sub>Multi-document tabs, Favourite Tools dock, live vector paper, Pen inspector, and floating glass tool rail.</sub>
</p>

---

Vector-first annotation studio built with **React 19**, **PDF.js**, **pdf-lib**, and **Tauri v2 + Rust** — runs on Windows, macOS, Linux, the browser, and as an installable PWA. Design tokens are documented in [`.impeccable.md`](./.impeccable.md).

## Features

- **19 Annotation Tools** — Hand (`H`), Select (`V`), Lasso (`Q`), Pen (`P`, pressure-sensitive vector ink), Highlighter (`M`), Text (`T`), Line (`L`), Arrow (`A`), Rectangle (`R`), Ellipse (`O`), Polygon (`G`), Dimension (`D`), Stamp (`S`), Eraser (`E`), Measure (`U`), Formula (`F`, KaTeX), Crop (`C`), Snapshot (`Shift+S`), and Image (`I`).
- **Assets & Presets** — 617 tool presets (21 groups), 98 original studio stamps (7 categories, plus custom stamps from snapshots), and a customizable 10-slot Favourite Tools dock.
- **22 Vector Paper Layouts** — Blank, ruled, dot grid, squared, millimeter, engineering, isometric, hexagon, Cornell, meeting notes, checklist, weekly planner, music staff, and storyboard — in A4, Letter, and A5 with 4 ink tones.
- **Fast PDF Engine** — Multi-tab workspace, 4 page view modes (`Ctrl+1..4`) + cover page toggle (`Ctrl+7`), page reorder/duplicate/rotate/delete/crop, PDF combining, bookmarks, and document-wide search (`Ctrl+F`).
- **Desktop Performance** — ISO 32000-1 incremental saves in Rust (`lopdf`), on-demand ranged PDF streaming (`pmpdf:`), single-instance windowing, and signed GitHub Releases auto-updates.
- **Markdown Studio (RTL/Persian-ready)** — Reader, editor, and synced split view with GFM tables, interactive task lists, KaTeX math, syntax-tagged code blocks, auto RTL detection, Persian slug folding (`ي`/`ك` → `ی`/`ک`), 50%–250% zoom, and A4 PDF export.
- **Export & Persistence** — Editable vector PDFs (with embedded annotation sidecar), flattened PDFs, IndexedDB autosave, and versioned `.pmbackup.json` workspace backups.
- **Presentation, Print & Themes** — Full-screen presentation mode (`Ctrl+Shift+P`), clean `@media print` output, Command Palette (`Ctrl+K`), and Light / Dark / Sepia glass themes.

## Install

- **Desktop Installers** — Download Windows (MSI/NSIS), macOS (Universal), or Linux (AppImage / `.deb` / `.rpm`) builds from [GitHub Releases](https://github.com/alrzfrscn/Dipion-Reader/releases).
- **Windows Quick Launcher (no Rust needed)** — Run `DipionReader-Desktop.cmd` to open a frameless Chromium `--app` window backed by Vite preview.
- **Windows Open-With Registration** — Add Dipion Reader to `.pdf` *Open with* menu (per-user, no admin rights):
  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\register-pdf-openwith.ps1
  ```
- **Web / PWA** — Install directly from any Chromium browser (`display: standalone`).

## Quick Start

Requires **Node.js 20+** (CI uses Node 22) and **Rust 1.88+** for Tauri builds.

```bash
# Web development & tests
npm install
npm run dev        # http://localhost:5173
npm test           # 41 test files, 447 passing tests
npm run build      # Type-check + production bundle in dist/

# Native desktop (Tauri v2)
# Linux deps: sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
npx @tauri-apps/cli dev
npx @tauri-apps/cli build
```

## Shortcuts

Shortcuts bind to physical keys (`event.code`), so they work seamlessly on **Persian** and other non-Latin keyboard layouts. Every binding is customizable in **Settings → Shortcuts**.

| Scope | Keys |
|---|---|
| **File & View** | `Ctrl+O` open · `Ctrl+S` save · `Ctrl+P` print · `Ctrl+F` search · `Ctrl+K` palette · `Ctrl+,` settings · `Ctrl+Shift+P` present · `0` fit · `Ctrl+0` 100% |
| **Layout** | `Ctrl+1` one page · `Ctrl+2` continuous · `Ctrl+3` two continuous · `Ctrl+4` two pages · `Ctrl+7` cover page |
| **Edit** | `Ctrl+Z` / `Y` undo/redo · `Ctrl+X/C/V/D` cut/copy/paste/duplicate · `Ctrl+A` select all · `Ctrl+G` / `Shift+G` group/ungroup |
| **Tools** | `H` hand · `V` select · `Q` lasso · `P` pen · `M` highlighter · `T` text · `L` line · `A` arrow · `R` rect · `O` ellipse · `G` polygon · `D` dimension · `S` stamp · `E` eraser · `U` measure · `F` formula · `C` crop · `Shift+S` snapshot · `I` image |
| **Text & Modifiers** | `Ctrl+B/I/U` style · `Ctrl+M` fit box · `Ctrl+Enter` commit · `Shift` snap/square/circle · `Space` temp pan · `Esc` cancel |

### Launch Flags

Works identically via URL query or desktop CLI (`--flag`, `/flag`, `flag=value`):

```text
?new=A4+Landscape&fullscreen=1&print=1
--new "A4 Squared 5 mm" --fullscreen --print
```

## Stack

| Layer | Technologies |
|---|---|
| **Frontend** | React 19, TypeScript 7, Tailwind CSS 4, Zustand 5, Lucide, Vite 8 |
| **PDF & Ink** | PDF.js 6 (`pdfjs-dist`), pdf-lib 1.17 (Web Worker), local quadratic-ribbon ink engine |
| **Markdown & Math** | `marked` 18, `DOMPurify` 3.5, `katex` 0.19 |
| **Desktop** | Tauri v2, Rust 1.88+, `lopdf` 0.47, `rfd` 0.17 (GTK3 on Linux), single-instance & signed updater |
| **Tests** | Vitest 5 (`41 files, 447 tests`) · Rust (`37 tests` in `src-tauri/src/`) |

## Notes

- Formulas and Markdown PDF exports are rasterised to preserve KaTeX layout and Persian shaping; text annotations remain vector.
- Desktop builds use WebView2 (Windows), WKWebView (macOS), and WebKitGTK (Linux); Safari and Firefox web builds are untested.
- App icons: `python scripts/make_icons.py` · Studio stamps: `node scripts/generate-stamps.mjs`.
- Docs: [`.impeccable.md`](./.impeccable.md) · [`CONTRIBUTING.md`](./CONTRIBUTING.md) · [`SECURITY.md`](./SECURITY.md) · [`CHANGELOG.md`](./CHANGELOG.md) · [`README.fa.md`](./README.fa.md).

## License

Released under the [MIT License](./LICENSE).
