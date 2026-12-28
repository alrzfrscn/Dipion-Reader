<div align="center">
  <img src="public/icon.svg" alt="Dipion Reader" width="96" height="96" />
  <h1>Dipion Reader</h1>
  <p><strong>A precision glass studio for PDF, paper, and Markdown.</strong></p>
  <p>
    Vector ink, shapes, rich text, LaTeX formulas, calibrated measurements, 98 studio stamps,<br />
    a Persian/RTL-aware Markdown studio, document combining, and presentation mode —<br />
    on Windows, macOS, Linux, the browser, and as an installable PWA.
  </p>
  <p>
    <a href="#features">Features</a> ·
    <a href="#installation--desktop-builds">Install</a> ·
    <a href="#quick-start">Quick Start</a> ·
    <a href="#keyboard-shortcuts">Shortcuts</a> ·
    <a href="#architecture">Architecture</a> ·
    <a href="README.fa.md"><strong>فارسی (Persian)</strong></a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/version-1.0.0-0a84ff?style=flat-square" alt="Version 1.0.0" />
    <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20PWA-14161b?style=flat-square" alt="Platforms" />
    <img src="https://img.shields.io/badge/tauri-v2-24C8D8?style=flat-square" alt="Tauri v2" />
    <img src="https://img.shields.io/badge/react-19-61DAFB?style=flat-square" alt="React 19" />
    <img src="https://img.shields.io/badge/typescript-7-3178C6?style=flat-square" alt="TypeScript 7" />
    <img src="https://img.shields.io/badge/rust-1.88%2B-dea584?style=flat-square" alt="Rust 1.88+" />
  </p>
</div>

<p align="center">
  <img src="docs/screenshot.jpg" alt="Dipion Reader interface showing multi-tab bar, Favourite Tools dock, live A4 Wide Ruled vector paper, Pen inspector popover, and floating tool rail" width="100%" />
</p>
<p align="center">
  <sub>Dipion Reader on Windows — multi-document tabs, Favourite Tools dock, live vector paper (A4 Wide Ruled 8.5 mm), Pen inspector with live preview, and floating glass tool rail.</sub>
</p>

---

Dipion Reader is a ground-up rebuild of the workflow, tool model, and persistence semantics of **PDF Annotator 10.0.0.1011**, replacing its closed-source Windows-only Delphi VCL + PDF-XChange stack with React 19, PDF.js, pdf-lib, and a native Tauri v2 + Rust desktop shell.

The visual direction — *Apple macOS Sequoia / iPadOS Freeform & Preview* precision glass — is defined in [`.impeccable.md`](./.impeccable.md): the page is the hero, every control floats above it in translucent glass, and nothing competes with the document.

---

## Features

### 19 Annotation & Canvas Tools

| Group | Tool | Shortcut | Capabilities |
|---|---|---|---|
| **Navigation & Selection** | Hand | `H` | Pan the viewport; hold `Space` temporarily from any tool. |
| | Select | `V` | Move, resize, rotate, flip, group/ungroup (`Ctrl+G` / `Ctrl+Shift+G`), align; `Ctrl+A` selects all annotations on the page. |
| | Lasso | `Q` | Freeform selection over ink strokes and shapes. |
| **Drawing & Text** | Pen | `P` | Pressure-sensitive vector ink via a local quadratic-ribbon engine; snapping, optional scratch-out erase, ink-on-text. |
| | Highlighter | `M` | Broad translucent marker with independent properties (never synced with the pen). |
| | Text | `T` | In-place text boxes with fill, frame, rounded corners, and type styles; `Ctrl+B/I/U`, `Ctrl+M` fit box. |
| | Line / Arrow | `L` / `A` | 15° angle snapping with `Shift`, 10 arrowhead and tail styles. |
| | Rectangle / Ellipse | `R` / `O` | Fill, opacity, and dash styles; hold `Shift` for squares and circles. |
| | Polygon | `G` | Click to add vertices, `Enter` to close, `Esc` to cancel. |
| | Dimension | `D` | Calibrated distance or area with extension lines, editable scale, and unit. |
| **Assets & Erasing** | Stamp | `S` | 98 built-in studio stamps across 7 categories plus custom stamps; drag, resize, rotate, flip. |
| | Eraser | `E` | Delete whole annotations or split ink strokes; optional rapid scribble erase. |
| **Precision & Media** | Measure | `U` | Distance, perimeter, area, and angle with calibrated scales, unit conversion, and zoom-independent labels. |
| | Formula | `F` | LaTeX expressions powered by KaTeX with live preview and post-insertion editing. |
| | Crop | `C` | Non-destructive visual page-box cropping preserved across export/reopen. |
| | Snapshot | `Shift+S` | Capture a region to clipboard, download as PNG, or save directly as a custom stamp. |
| | Image | `I` | Insert PNG, JPEG, WebP, or SVG images; paste straight from the clipboard. |

Additional productivity instruments:
- **Favourite Tools Dock** — 10 curated quick-access presets out of the box (0.5 / 1 / 1.5 mm blue pens, yellow/green/cyan/red highlighters, blue line, blue arrow, blue text), customizable and backed up with your workspace.
- **617 Tool Presets** — organized across 21 groups in a lazy-loaded JSON catalogue split from the main bundle.
- **98 Original Studio Stamps** — Status (16), Office (12), Study (16), Marks (16), Numbers (16), Pointers (12), and Priority (10), generated from Lucide glyphs as 4× transparent PNGs.

### Documents, Pages & Performance

- **Multi-document tabs** with dirty-tab close guards and per-tab page lists.
- **4 Page View Modes** — One page (`Ctrl+1`), One page continuous (`Ctrl+2`), Two pages continuous (`Ctrl+3`), Two pages (`Ctrl+4`), plus Separate cover page toggle (`Ctrl+7`).
- **Page operations** — reorder, duplicate, rotate, delete, and crop individual pages.
- **Combine PDFs** — merge open document tabs (excluding Markdown) and external PDF files with drag/reorder controls.
- **22 Parametric Vector Paper Layouts** across **A4, Letter, and A5** in **4 ink tones** (Neutral, Blue, Warm, Green) — drawn live as crisp vector geometry, never raster images:
  - *Basic:* Blank, Header Notes, Dot Grid 5 mm, Dot Grid 7 mm
  - *Ruled:* Narrow 6 mm, College 7 mm, Wide 8.5 mm, Margin, Double-Margin
  - *Grid:* Squared 5 / 7 / 10 mm, Millimeter 1 mm, Engineering 2 mm, Isometric, Hexagon 6 mm
  - *Structured:* Cornell Notes, Meeting Notes, Checklist, Weekly Planner, Music Staff, Storyboard
- **Document-wide Search (`Ctrl+F`)** — whole-word toggle across PDF text, annotations, and Markdown.
- **Bookmarks & Outline** — reads imported PDF outlines and persists custom bookmarks inside the editable sidecar.
- **ISO 32000-1 Incremental Saves (Desktop)** — the Rust backend appends only modified pages, annotations, and the sidecar using `lopdf::IncrementalDocument`, keeping large PDFs fast and memory-light with automatic fallback to full `pdf-lib` export when structural edits occur.
- **Ranged PDF Streaming (Desktop)** — a custom `pmpdf:` protocol streams PDF bytes on demand to PDF.js instead of loading entire multi-megabyte documents into WebView memory.
- **Editable & Flattened Export** — editable PDFs write vector ink/text/shapes plus a `/PDFMasterAnnotations` catalog sidecar; flattened PDFs bake annotations directly into the page tree.

### Markdown Studio (Persian & RTL-Native)

- **Reader, Editor & Synchronised Split View** for `.md` / `.markdown` files with loop-free proportional scroll syncing.
- **Rich GFM rendering** — tables, interactive task lists (click checkboxes to toggle), KaTeX inline & block math, DOMPurify sanitization, syntax-tagged code blocks with copy buttons, live word count, and reading time.
- **Persian & RTL-aware** — automatic per-document RTL direction detection, heading slugs that fold Arabic `ي`/`ك` to Persian `ی`/`ک` while preserving Persian letters and legacy TOC anchors.
- **Zoom & Export** — `Ctrl`+wheel or pinch zooms `50%`–`250%` (`Ctrl+0` resets); `Ctrl+S` saves the `.md` source; export as a paginated A4 PDF or open directly as a new annotatable tab.

### Presentation, Print & Themes

- **Presentation mode (`Ctrl+Shift+P`)** — distraction-free full-screen sheet with a minimal bottom stepping bar.
- **Print (`Ctrl+P`)** — dedicated `@media print` pipeline that hides all chrome and prints the active document cleanly.
- **Three glass themes** — Light, Dark, and Sepia (system-aware default).
- **Signed Auto-Updater (Desktop)** — checks GitHub Releases (`latest.json`), shows download progress in-app, installs signed updates, and relaunches automatically.
- **Single-Instance Desktop Shell** — opening another PDF or Markdown file focuses the running window and adds a new tab.
- **Command Palette (`Ctrl+K`)** — fast keyboard access to actions, tools, and view modes.

---

## Installation & Desktop Builds

### Pre-built Releases (Windows, macOS, Linux)

GitHub Actions (`.github/workflows/release.yml`) builds signed release artifacts automatically for every `v*` tag:

| Platform | Target / Installer | Notes |
|---|---|---|
| **Windows** | MSI / NSIS installer (`.exe`) | WebView2 runtime; includes built-in auto-updater. |
| **macOS** | Universal binary (`universal-apple-darwin`) | Supports both Apple Silicon and Intel Macs. |
| **Linux** | AppImage / `.deb` / `.rpm` (`ubuntu-22.04`) | Uses `libwebkit2gtk-4.1` and `rfd` with GTK3 backend. |

Download the latest release from [GitHub Releases](https://github.com/alrzfrscn/Dipion-Reader/releases).

### Windows Zero-Dependency Launcher (No Rust Required)

Double-click **`DipionReader-Desktop.cmd`** (runs `scripts/launch-desktop.ps1`):
- builds `dist/` if missing or stale (pass `-Rebuild` to force),
- starts Vite preview on `http://localhost:4173`,
- opens a frameless Edge/Chrome `--app` window (1440×900) with its own profile (`%LOCALAPPDATA%\DipionReader\DesktopProfile`),
- stops the preview server automatically when the window closes.

To add Dipion Reader to Windows' per-user **Open with** menu for `.pdf` files (no admin rights, does not override your default reader):

```powershell
powershell -ExecutionPolicy Bypass -File scripts\register-pdf-openwith.ps1
```

### PWA (Web)

Dipion Reader ships a `manifest.webmanifest` with `display: standalone`, `window-controls-overlay`, and vector/maskable icons — install it directly from any Chromium-based browser.

---

## Quick Start

### Prerequisites

- **Node.js 20+** (CI builds with Node 22)
- **Rust 1.88+** (only required for native Tauri desktop builds)

### Web Development

```bash
npm install
npm run dev        # Development server at http://localhost:5173
npm run build      # Type-check (tsc -b) + production bundle in dist/
npm run preview    # Serve dist/ at http://localhost:4173
npm test           # Run 41 unit test files (447 tests) with Vitest
```

### Native Desktop Development & Build (Tauri v2)

```bash
# Linux only — install system dependencies first:
# sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf

npm install
npm run build
npx @tauri-apps/cli dev      # Launch desktop window wired to Vite on :5173
npx @tauri-apps/cli build    # Produce native installers for the current OS
```

Desktop configuration lives in [`src-tauri/tauri.conf.json`](./src-tauri/tauri.conf.json) (product name **Dipion Reader**, identifier `com.dipionreader.desktop`, file associations for `.pdf`, `.md`, and `.markdown`, window 1440×900 maximized, min 1024×680).

To regenerate application icons after editing the source logo, run `python scripts/make_icons.py` (requires Pillow). To regenerate the 98 studio stamp PNGs, run `node scripts/generate-stamps.mjs`.

---

## Keyboard Shortcuts

Shortcuts match **physical key codes** (`event.code`), so they keep working seamlessly even when your keyboard layout is switched to **Persian** or another non-Latin layout.

| Scope | Shortcut → Action |
|---|---|
| **File** | `Ctrl+O` open · `Ctrl+S` save editable PDF / Markdown · `Ctrl+P` print |
| **Edit** | `Ctrl+Z` undo · `Ctrl+Y` redo · `Ctrl+X` cut · `Ctrl+C` copy · `Ctrl+V` paste · `Ctrl+D` duplicate · `Ctrl+A` select all · `Ctrl+G` group · `Ctrl+Shift+G` ungroup · `Delete` remove · arrow keys nudge |
| **View & Search** | `Ctrl+K` command palette · `Ctrl+F` search · `Ctrl+,` settings · `Ctrl+Shift+P` presentation · `0` fit page · `Ctrl+0` zoom 100% |
| **Page Layout** | `Ctrl+1` one page · `Ctrl+2` one page continuous · `Ctrl+3` two pages continuous · `Ctrl+4` two pages · `Ctrl+7` separate cover page |
| **Tools** | `H` hand · `V` select · `Q` lasso · `P` pen · `M` highlighter · `T` text · `L` line · `A` arrow · `R` rectangle · `O` ellipse · `G` polygon · `D` dimension · `S` stamp · `E` eraser · `U` measure · `F` formula · `C` crop · `Shift+S` snapshot · `I` image |
| **Text Editing** | `Ctrl+B/I/U` bold / italic / underline · `Ctrl+M` fit box · `Ctrl+Enter` commit · `Esc` cancel |
| **Modifiers** | `Shift` 15° snap / square / circle · `Space` temporary pan · `Esc` cancel polygon / measure |

Every shortcut can be rebound in **Settings → Shortcuts**, complete with conflict detection, per-action reset, and inclusion in workspace backups.

---

## Launch Contract (Browser & Desktop)

Both URL queries and desktop CLI flags are parsed by the same tested parser ([`src/lib/bootArgs.ts`](./src/lib/bootArgs.ts)):

| Intent | URL Query | CLI Arguments |
|---|---|---|
| New paper, portrait | `?new=A4` | `--new "A4"` or `/new:"A4"` |
| New paper, landscape | `?new=A4+Landscape` | `--new "A4 Landscape"` |
| Exact paper layout | `?new=A4+Squared+5+mm` | `--new "A4 Squared 5 mm"` |
| Presentation mode | `?fullscreen=1` | `--fullscreen` |
| Print on open | `?print=1` | `--print` |

- Paper names resolve to the least busy matching layout (`Blank` → `Ruled` → `Squared` → `Grid`).
- Boolean flags accept `1`, `true`, `yes`, `on` (and `0` / `no` to turn them off).
- Supported flag spellings: `--flag`, `/flag`, `flag=value`.

---

## PDF Annotator 10 → Dipion Reader

Reconnaissance of PDF Annotator 10.0.0.1011 revealed a Windows-only process gluing together Delphi VCL + DevExpress, the closed-source **PDF-XChange Editor SDK 10.8.4.409** (41.5 MB DLL), **ImageEn 8.1.5.0**, and an MPRESS-packed executable — totalling 93.9 MB across 18 files, an 8.4+ MB startup XML file, and annotations rasterised as transparent bitmaps at a fixed save-time DPI.

Dipion Reader preserves the workflow, presets, measurement model, and shortcut contract while moving to an open, vector-first, cross-platform architecture:

| Dimension | PDF Annotator 10.0.0.1011 | Dipion Reader 1.0.0 |
|---|---|---|
| **Platforms** | Windows only (x86/x64 native) | Windows, macOS (Universal), Linux, browser, installable PWA |
| **UI Stack** | Delphi VCL + DevExpress, bitmap glyphs | React 19 + Tailwind CSS 4, Lucide icons, CSS glass tokens |
| **PDF Engine** | Closed PDF-XChange Editor SDK (GDI) | PDF.js 6 (render) + pdf-lib 1.17 (write) + `lopdf` 0.47 (incremental Rust save) |
| **Annotation Model** | Transparent raster images on save | Vector geometry & images, written as vector PDF content |
| **Save Quality** | Fixed by chosen DPI (72–1200) | Zoom-independent vectors; images kept at source resolution |
| **Incremental Save** | Proprietary sidecar + "melt" step | ISO 32000-1 incremental updates in Rust + automatic fallback |
| **Footprint** | 93.9 MB across 18 files + language packs | 2.93 MB JS across 14 chunks (`dist/` total 6.44 MB with fonts, worker & stamps) |
| **Tool Presets** | 617 presets in ~8.7 MB XML parsed at startup | 617 presets across 21 groups in lazy-loaded JSON |
| **Stamps** | GIFs hex-encoded inside XML | 98 original 4× transparent PNG studio stamps + custom saved stamps |
| **Paper Templates** | 129 XML templates | 22 parametric vector layouts × 3 sizes × 4 ink tones |
| **Markdown** | Not supported | Reader, editor & synced split view with RTL/Persian & KaTeX |
| **Themes** | Windows/skin based | Light, Dark, and Sepia glass themes |
| **Updates** | Bundled update wizard | Signed GitHub Releases auto-updater (desktop) + web deploys |

---

## Architecture

### Tech Stack

| Layer | Technologies |
|---|---|
| **UI & Styling** | React 19, Tailwind CSS 4, Lucide Icons, Inter Variable |
| **State Management** | Zustand 5 (`useDocStore`, `useToolStore`, `useAnnotationStore`, `useUIStore`, `useFavoritesStore`, `useContextMenuStore`) |
| **PDF Read & Render** | PDF.js 6 (`pdfjs-dist`) + custom `pmpdf:` ranged protocol (desktop) |
| **PDF Write & Export** | pdf-lib 1.17 (Web Worker) + Rust `lopdf` 0.47 incremental updates |
| **Vector Ink** | Local quadratic-ribbon engine (`src/lib/ink.ts`), zero external ink dependencies |
| **Markdown & Math** | `marked` 18, `DOMPurify` 3.5, `katex` 0.19 |
| **Desktop Shell** | Tauri v2, Rust 1.88+, `rfd` 0.17 (GTK3 on Linux), single-instance & signed updater plugins |
| **Build & Test** | Vite 8, TypeScript 7, Vitest 5 (jsdom) |

### Directory Structure

```text
src/
├── App.tsx                    # Shell: layout, shortcut router, boot args, autosave, export
├── components/
│   ├── TopBar, Sidebar, ToolBar, FavoriteToolsBar, Inspector, StatusLine, ZoomPill
│   ├── CombineModal, CommandPalette, ContextMenu, SearchBar, SettingsModal
│   ├── NewDocumentModal, MarkdownViewport, PresentationBar, UpdatePopup
│   ├── PresetGallery, StampGallery, StampLibrary, EmptyWorkspace
│   ├── canvas/
│   │   ├── PaperViewport      # Pan/zoom/fit, virtualized page stage, layout modes
│   │   ├── PaperSheet         # Live SVG paper drawn from millimetre primitives
│   │   ├── PdfBackground      # Rasterised PDF source page layer
│   │   ├── AnnotationLayer    # Drawing, selection, snapshot, and tool dispatch
│   │   ├── SelectionOverlay   # Transform handles & mini action bar
│   │   ├── TextView/Editor, FormulaView/Editor
│   │   └── MeasureOverlay, CropOverlay, SnapshotBar
│   └── ui/                    # Shared chips, selects, switches, custom color picker
├── stores/                    # Zustand 5 state stores
├── lib/
│   ├── pdfEngine, pdfWorker, pdfWorkerClient, incrementalSave, combine
│   ├── annotationTypes, annotationGeometry, annotationSanitize, arrowGeometry
│   ├── textLayout, textFonts, bidi, ink, paper, pageLayout, pageUtils
│   ├── markdown, formula, formulaRaster, measure, customStamps, stampCatalog
│   ├── pdfSearch, searchText, bookmarks, presets, tools, sync, images, raster
│   └── storage, autoSave, save, nativeFiles, openFiles, prefs, shortcuts, bootArgs, updater
└── data/                      # 617 presets, 21 groups, 98 stamps, 22 paper layouts

src-tauri/
├── src/
│   ├── main.rs                # Tauri commands, pmpdf: protocol, single-instance, file registry
│   └── pdf_incremental.rs     # ISO 32000-1 incremental save via lopdf
├── tauri.conf.json            # Bundle, CSP, file associations, updater config
└── Cargo.toml                 # Rust dependencies & platform targets

scripts/
├── launch-desktop.ps1         # Windows zero-dependency Chromium app launcher
├── register-pdf-openwith.ps1  # Windows per-user "Open with" registration
├── make_icons.py              # Regenerate app & bundle icons (Pillow)
└── generate-stamps.mjs        # Generate 98 studio stamp PNGs from Lucide glyphs

public/                        # manifest.webmanifest, sw.js, boot-guard.js, icons, stamps
.github/workflows/release.yml  # Cross-platform CI build & signed Tauri release pipeline
```

### Persistence & Workspace Backups

| Layer | Location / Key | Contents |
|---|---|---|
| **IndexedDB** | `dipion-reader` → `workspace` | Workspace meta + per-tab records (pages & annotations) |
| **IndexedDB** | `dipion-reader` → `pdf-blobs` | Imported PDF bytes kept separate from structural edits |
| **`localStorage`** | `pm.customStamps`, `pm.measure.scales`, `pm.measure.scale`, `pm.shortcuts`, `pm.prefs`, `pm.favoriteTools`, `pa.theme` | Custom stamps, scales, shortcuts, preferences, favourites, theme |
| **PDF Sidecar** | Catalog key `/PDFMasterAnnotations` (`pm1:` + base64 JSON) | Page map, annotations, `baseByteLength`, and bookmarks |
| **Backup File** | `*.pmbackup.json` (version 2) | Full snapshot of all tabs, annotations, and studio stores |

Version 1 workspace backups (tabs only) remain importable; missing preference stores are left untouched.

---

## Testing & Verification

| Check | Command | Status |
|---|---|---|
| **Type-check & Build** | `npm run build` | `tsc -b && vite build` |
| **Unit Tests (TS)** | `npm test` | **41 test files, 447 tests passing** |
| **Unit Tests (Rust)** | `cargo test` (in `src-tauri`) | 37 tests (`25` in `main.rs`, `12` in `pdf_incremental.rs`) |
| **Shell Check** | `cargo check` (in `src-tauri`) | Compiles cleanly with Rust 1.88+ |

---

## Known Limitations

- **Formula export is raster.** KaTeX relies on stylesheets/fonts unavailable inside an isolated SVG raster document, so formulas render to crisp PNGs on export while text annotations stay vector.
- **Markdown PDF export is rasterised page by page.** This preserves exact Persian shaping, tables, and KaTeX layout, though exported text is not selectable; the `.md` file remains the editable source.
- **Print pipeline** uses the DOM print view (`@media print`); pages are rasterised with a 2× floor to keep output sharp.
- **Snapshot capture** is best-effort for PDF pages that have not finished painting yet.
- **Desktop webview engines** are Chromium/WebKit based (WebView2 on Windows, WKWebView on macOS, WebKitGTK on Linux); Safari and Firefox web usage is untested.
- **Compressed third-party sidecars** — the raw-byte fast scan only locates `/PDFMasterAnnotations` in uncompressed sections; older compressed exports may open without their editable sidecar data.

---

## Related Documents

- [`.impeccable.md`](./.impeccable.md) — Design direction, color tokens, typography scale, glass rules, and component grammar.
- [`README.fa.md`](./README.fa.md) — مستندات کامل به زبان فارسی.
