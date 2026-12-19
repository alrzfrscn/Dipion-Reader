# Design: PDF-Master × Whiteboard, and Office-like Authoring Editors

- **Date:** 2026-12-19
- **Status:** Draft — awaiting user approval
- **Approach chosen:** Hybrid (shell + PDF↔whiteboard first, then the four editors on a shared core)
- **Related:** `AGENTS.md` (constitution), `docs/authoring-core/reference/ms-feature-catalog.md` (parity reference), `docs/authoring-core/reference/gap-map.md`, `docs/adr/0001`, `docs/adr/0002`

## 1. Intent and why

The user wants three things, in their words:

1. **PDF-Master and the whiteboard should be combined.** Today the PDF app and the whiteboard view do not share documents, state, undo or persistence.
2. **Whiteboard, Word, PowerPoint and Excel must actually work and be as close as practical to Microsoft Whiteboard / Word / PowerPoint / Excel.**
3. **All capabilities must be found by research first** — done: `ms-feature-catalog.md` lists 168 items with stable IDs (`WB-01…`, `WD-01…`, `XL-01…`, `PP-01…`) grouped Core / Advanced / Expert / Out of scope.

What exists today (evidence from the architecture review):

| Area | State |
|---|---|
| PDF-Master | Mature: tabs (`DocumentTab`), zustand stores, IndexedDB workspace + blobs, pdf.js rendering (`renderPdfPage`), mm-based annotations (pen/marker/shape/stamp/text/formula), ink, stamps, bookmarks, search, autosave, native files, PDF save. |
| Whiteboard | Two prototypes (`WhiteboardShell` = placeholder canvas, `InteractiveCanvas` = reducer + scene graph). No document identity, no persistence, local-only undo, no PDF connection. |
| Word / Flow | `FlowEditor` edits a `Section` in local `useState`, `contentEditable` blocks (paragraph + 3 headings + 2 list kinds). No persistence/undo. |
| Excel / Sheet | `SheetGrid` is an HTML table, edit on double-click; `sheet/model.ts` + formula engine (~40 functions). No persistence/undo. |
| PowerPoint / Slides | `SlideEditor` is a list + preview of `SlideDeck`; title edit only. No persistence/undo. |
| Authoring core | Scene graph, camera, Canvas2D renderer, ink engine, CRDT op-log (`crdt/doc.ts`), UDM + EditOp validators, `.sci` packer, OOXML patch helpers exist but are **not wired to the app** except the whiteboard prototype. Renderer duplicates `SceneNode` types. |
| Build health | 646 tests pass, but `tsc -b` fails: 3 type errors in uncommitted `formula/engine.ts` work; vitest does not type-check. |

The four authoring views are mounted as a global "view" chip in `App.tsx` (`useState<"pdf"|"whiteboard"|…>`), not as documents; they hold state inside React components and receive no props. That is why they feel like prototypes: nothing they do survives a reload, a tab switch, or an undo.

## 2. Goals, non-goals, anti-goals

### Goals

- **One app, one document strip.** PDF, Markdown, Whiteboard, Doc (Word), Sheet (Excel), Deck (Slides) are all *document kinds* in PDF-Master's tab system, with autosave, restore, undo/redo, open/save, dirty state, and titles.
- **PDF ↔ whiteboard is a real model relationship**, not an export:
  - any PDF page can be placed on a whiteboard as a first-class object (rendered at real proportions, with its annotations);
  - the whiteboard's ink/shape/text tools are the same tools the PDF annotator uses;
  - a board can be exported to PDF and (later) board ink can be committed back to the source page as mm annotations.
- **Core parity for all four editors**: every "Core" item in `ms-feature-catalog.md` is implemented, tested, persisted and undoable; selected Advanced items follow. The Chrome resembles the Microsoft app (ribbon-like toolbar, formula bar/name box, slide pane, ink toolbar) while behaving correctly for RTL/Farsi.
- **One model per the constitution**: UDM (L1 flow, L2 scene graph, L3 compute) + CRDT op-log + ULID ids + provenance; all mutations through a command/transaction channel (so AI `EditOp[]` can use it without a second path).
- **Local-first and honest**: everything works offline; nothing claims verification or parity it does not have; out-of-scope items stay out.

### Non-goals

- 1:1 parity with Microsoft Office (500+ functions, VBA, mail merge, Power Query/DAX, Copilot, cloud co-authoring). These are catalogued as Expert/Out-of-scope and are not commitments.
- Cloud sync/accounts/collaboration server (CRDT merge stays local-first; collab server is a later workstream).
- Rewriting PDF-Master's PDF engine, annotation behavior or save format.
- Real AI providers (gateway/verifier stubs stay stubs for now; only the hook structure is respected).

### Anti-goals (failure even if something "works")

- Four separate sources of truth, or editors that still hold document state in component `useState`.
- Losing existing workspaces, PDF annotations, or breaking PDF-Master's current save/reopen behavior.
- Features that render but do not persist/undo (the prototype failure mode).
- VBA/macro execution, hidden network egress, or policy-overridable AI mutation.
- RTL/Farsi text treated as an afterthought (wrong shaping/bidi, broken Persian numerals/ZWNJ).

## 3. Constraints

- **Constitution** (`AGENTS.md`): 10 decisions; dependency DAG; 15–30 min tasks with test/measurable acceptance; contracts before implementation; ADR per consequential decision; license scan for new deps (no GPL/AGPL in the client); RTL/Farsi from day zero; performance budgets (keystroke→paint p95 ≤16 ms, ink→pixel p95 ≤20 ms, recalc 100k cells ≤150 ms, 50k-node canvas ≥55 fps, large-doc memory ≤600 MB).
- **Existing code facts** the design must respect:
  - `DocumentTab` (`src/lib/types.ts`) currently discriminates PDF vs Markdown by the presence of `markdown`; pages/annotations are page-local millimetres; `PdfSource.bytes` lets a workspace restore recreate object URLs.
  - Workspace persistence = IndexedDB `pdf-master` → `workspace` (per-tab records) + `pdf-blobs`; `saveWorkspace/loadWorkspace` in `src/lib/storage.ts`; `.pmbackup.json` backup.
  - PDF rasterization: `renderPdfPage(url, page, canvas, cssW, cssH, quality)` (`src/lib/pdfEngine.ts`) works on any canvas at any scale; `captureRegion` (`src/lib/raster.ts`) composites page + annotations at a chosen DPI.
  - Undo today: `useDocStore` snapshot history (40 entries, per tab) for PDF/MD; separate unbounded history in the whiteboard reducer; `crdt/doc.ts` unused. Three disjoint systems.
  - Whiteboard scene: `SceneNode.type` is `frame|shape|ink|text|equation|image|chart|group`; `renderer/canvasRenderer.ts` re-declares its own copies of these types and has no renderer for `image`/`chart`.
  - `authoring-core/persistence/localStore.ts` + `core-model/sciPackage.ts` provide a `.sci` package format that nothing in the app imports yet.
  - `flow/sheet/slides/whiteboard` models exist with a small API surface and tests; they are the seed, not the target.
- **Dependency policy:** no new dependency without a license-checked Spike ADR. Likely candidates to evaluate: ProseMirror (MIT) for the Flow surface, Yjs/Loro pending ADR-0002, a virtualizer or a hand-written one (prefer hand-written for the grid).

## 4. Approaches considered

| | Approach A — Feature-first | Approach B — Model-first | **Approach C — Hybrid (chosen)** |
|---|---|---|---|
| What happens first | Keep the five separate views; fill each one with Microsoft-like features one by one | Finish UDM/CRDT/contracts, then build UI over them | Unify the shell and tab/document model; wire PDF↔whiteboard; then build each editor on the shared core, guided by the catalog |
| Pros | Fast visible progress per view; low risk to PDF-Master | Cleanest architecture; matches constitution exactly | User-visible integration early; constitution-compliant foundations; each editor builds on shared undo/persistence/command layers |
| Cons | Four sources of truth; rework when they must share; whiteboard+PDF stays superficial (violates decisions #1/#2) | Nothing visible for a long time; model designed without UI feedback | Needs discipline to avoid two sources of truth during transition; more coordination |
| Fit | Contradicts the user's "combine PDF-Master with whiteboard" | High | High — chosen by the user |

## 5. Architecture (the how)

### 5.1 Document kinds and tabs

Extend `DocumentTab` with an explicit kind and an optional authoring payload. Backward compatibility: records without `kind` keep the current derivation (`markdown` present → MD, else PDF).

```ts
type TabKind = 'pdf' | 'markdown' | 'board' | 'doc' | 'sheet' | 'deck';

interface DocumentTab {
  // …existing fields…
  kind?: TabKind;                       // absent = legacy PDF/MD
  authoring?: AuthoringPayload;         // only when kind is board/doc/sheet/deck
}

interface AuthoringPayload {
  udm: UdmDocument;                     // canonical source of truth (contracts/udm.schema.json)
  format?: 'sci' | 'docx' | 'xlsx' | 'pptx';
  shadow?: ShadowPackageMeta;           // present when created from a foreign OOXML file
  selection?: unknown;                  // per-document selection (not persisted)
}
```

- **Per-tab view replaces the global `view` state.** `App.tsx` renders the active tab by its kind:
  - `pdf` → existing PDF workspace (`PaperViewport`, `ToolBar`, `Inspector`, …), unchanged.
  - `markdown` → existing markdown viewport.
  - `board` → Whiteboard editor.
  - `doc` → Flow editor.
  - `sheet` → Sheet editor.
  - `deck` → Slides editor.
- **Creating documents:** a File menu / New menu (and command palette) offers "New Whiteboard / Document / Workbook / Presentation" and "Open…" (PDF, MD, `.sci`, later `.docx/.xlsx/.pptx`). The old five view chips are replaced by this model; nothing else in the PDF workspace moves.
- **Projection of one UDM** (decision #1/#2):
  - **board**: UDM with a scene-graph root frame (`attrs.kind = 'board'`) and node kinds sticky/shape/ink/text/image/equation/group/pdf-page, plus background attrs.
  - **deck**: same scene graph; top-level `frame` nodes are slides with constrained bounds (16:9 default 960×540 world px). Whiteboard↔Deck are model operations (`planBoardToDeck`, `planDeckToBoard`), never exports (decision #2).
  - **doc**: L1 flow tree under a UDM root: section → paragraph/heading/list/table/image/page-break → runs with marks.
  - **sheet**: UDM nodes of kind `sheet` → rows/cells/styles + L3 compute graph for formula dependencies.
  - Every node: stable ULID id, fractional ordering (`attrs.order` or index), typed `attrs`, optional provenance (L4) and `understood:false` preservation for foreign data.
- **Mutation channel:** every edit (human or AI) is a transaction: `applyTx(doc, ops) -> { doc, inverseOps }` through a single `EditBus`, recorded in `crdt/doc.ts` op-log and pushed onto the tab's history. AI proposals remain `EditOp[]` validated by `validateEditOp` (already in `core-model/`).
- **Undo:** a single `HistoryPort` per tab. Authoring tabs start with the op-log + inverse-op stack; PDF tabs keep `useDocStore` history until the CRDT integration (ADR-0002) lands. Whiteboard's local reducer history is removed in favour of this port. Cross-view operations (e.g. "send page to board") are one transaction on the target tab and leave the source tab unchanged.

### 5.2 Shell and shared UI

- **Command registry** (`src/authoring-core/shell/`): `{ id, title, icon?, shortcut?, isEnabled?(ctx), isChecked?(ctx), run(ctx) }`, grouped into ribbon tabs per editor (Home/Insert/… like the Microsoft app). The registry drives: ribbon buttons, keyboard shortcuts, the existing command palette, and (later) MCP/AI tool mapping.
- **Ribbon component:** one accessible component (tab row + groups + buttons + dropdowns/toggles) styled with the app's existing CSS variables. Each editor registers its own tabs/groups (Office-like layout: e.g. Sheet = Home/Insert/Formulas/Data/View; Flow = Home/Insert/Layout/Review/View; Slides = Home/Insert/Design/Transitions/Animations/Slide Show/View).
- **Per-editor chrome (Core items):**
  - Whiteboard: left Create panel (sticky, text, shapes, images, PDF page, templates) + top ink toolbar (3 pens with colour/thickness, highlighter, eraser, lasso, undo/redo) + background settings + zoom controls (WB-01…WB-14 style).
  - Sheet: name box + formula bar, column/row headers, sheet tabs, status bar (sum/avg/count), ribbon (XL-02…XL-21).
  - Flow: style gallery, font/paragraph toolbar, page surface with margins/rulers, navigation pane (WD-02…WD-19).
  - Slides: left thumbnail pane, centre slide canvas, notes pane, ribbon, present mode (PP-02…PP-20).
- **Look and feel:** familiar Office layout and affordances (ribbon, panes, handles, drag-fill, context menus) implemented with the project's existing theme tokens — no copy of Microsoft assets or logos.

### 5.3 PDF ↔ Whiteboard integration

**PDF page as a scene node.**
- Node: existing `image` type with `attrs = { kind: 'pdf-page', source: { tabId?, pageId?, pdfUrl?, pageNumber, widthMm, heightMm }, rasterKey?, overlay: 'annotations' }`, `bounds` in world px.
- Coordinates: world unit = CSS px at zoom 1; `PX_PER_MM = 96 / 25.4` (shared constant). A 210×297 mm page is 793.7×1122.5 world px; annotation mm→world is a pure scale.
- Rasterization: `renderPdfPage` into an offscreen canvas gives a page bitmap at any bucket scale (e.g. 1×, 2×). Cache key = `pdfUrl|pageNumber|pixelWidthBucket`; cache is derived and not persisted. Annotation overlay: render `DocumentPage.annotations` with the existing ink paths (`ink.ts`) / SVG path generation into the same canvas (or a second layer) so they travel with the page image.
- Missing source: if the source PDF tab/blob is gone, the node shows a placeholder with the last cached raster if available; no crash, no data loss.
- Entry points:
  1. PDF page toolbar/context menu → **"Send to whiteboard"**: opens a new board tab (or appends to an existing board), inserts the page node centred in the viewport, switches to the board tab. Source PDF tab and its history are untouched.
  2. Whiteboard → Insert → **PDF page**: pick from open PDF tabs and page numbers.
  3. (Later) drag a page thumbnail from the PDF sidebar onto a board.
- **Board → PDF:** render a board region/selection to PDF pages with `pdf-lib`; export the whole board as one multi-page PDF or a single large page. "Apply ink to source PDF" (world px → page-local mm → real `Annotation[]`) is an explicit later slice because it mutates the PDF tab and must be one undoable transaction there.
- **Shared tools:** whiteboard ink/shape/sticky/text use the same colour palettes, stroke smoothing (`inkEngine`/`ink.ts`), and gesture conventions as the PDF annotator. Existing PDF annotation tools are not removed or altered.

### 5.4 Whiteboard editor (Office-like core)

- Extend `whiteboard/store.ts` into the tab-backed document store; remove the placeholder `WhiteboardShell` canvas; keep `InteractiveCanvas`'s scene rendering through the shared renderer.
- **Tools (Core):** 3 pens with per-pen colour + thickness and 15-colour palette (WB-03), highlighter (WB-04), stroke/area eraser (WB-05), lasso multi-select (WB-06), sticky notes with editable text (WB-07), text boxes with font/size/colour (WB-08), shapes — rect, ellipse, triangle, line, arrow, diamond (WB-09), images from file (WB-10), object manipulation: drag, 8-handle resize, rotate, snapping + alignment guides, z-order (WB-11, WB-25), undo/redo (WB-12), autosave + rename (WB-13), export PNG/SVG/PDF (WB-14).
- **Advanced selected:** backgrounds grid/lines/dots + colour (WB-19), templates gallery (WB-18), full keyboard shortcut map incl. `Alt+W/H/X/A/B` (WB-28), arrow pen (WB-16), lock (WB-22), ink beautification + shape recognition via deterministic T0 geometry (WB-15 — no LLM).
- **Deferred:** live cursors/reactions/follow mode/video/loop (WB-20…27) require collaboration or cloud services.
- **Renderer:** extend `renderer/canvasRenderer.ts` to draw `image` (bitmap), sticky, text, shapes incl. ellipse/triangle/arrow, ink; deduplicate `SceneNode` types by importing from `scene-graph`; add selection/handles overlay, hover cursor, and culling budget test (50k nodes ≥55 fps harness). Canvas2D is the baseline; WebGPU is not required by this design.

### 5.5 Excel / Sheet editor (Office-like core)

- **Model** (`sheet/model.ts`): multi-sheet workbook (add/rename/reorder/duplicate/delete, XL-03), cell = value/formula/type + style + number format, row/column sizes, merges, freeze panes, hidden rows/cols, defined names, tables, filters, sort state. `evaluateSheet` becomes incremental over the L3 compute graph (dirty propagation; `computedAt`/`envHash` metadata per constitution).
- **Formula engine** (`formula/engine.ts`): finish the in-progress string/IFERROR work (fix the 3 TS errors and the unterminated-string hack), then add functions in tested batches to cover XL-11 and more: logical (`IF`, `IFS`, `AND`, `OR`, `NOT`, `IFERROR`), math (`SUM`, `SUMIF(S)`, `COUNT`, `COUNTA`, `COUNTIF(S)`, `AVERAGE`, `MIN`, `MAX`, `ROUND*`, `ABS`, `MOD`, `POWER`, `PRODUCT`), text (`CONCAT`, `LEN`, `LEFT`, `RIGHT`, `MID`, `TRIM`, `LOWER`, `UPPER`, `TEXT`, `FIND`, `SUBSTITUTE`), lookup (`VLOOKUP`, `HLOOKUP`, `INDEX`, `MATCH`, `XLOOKUP` later), date (`TODAY`, `NOW`, `DATE`, `YEAR`, `MONTH`, `DAY`), errors (`#DIV/0!`, `#VALUE!`, `#NAME?`, `#REF!`, `#N/A`, `#NUM!`); absolute/relative refs and `F4` toggling (XL-10); recalc budget test.
- **Grid UI:** virtualized rows/columns (render only the visible window), headers, name box, formula bar, in-cell editor with F2/typing, selection model (single, drag range, Shift-click extend, Ctrl discontiguous, whole row/col, Ctrl+A), keyboard model (arrows, Tab/Enter, Ctrl+arrows, Ctrl+Home, PageUp/Down, Delete, Escape), fill handle + auto-fill series/patterns, clipboard copy/cut/paste (internal + TSV), insert/delete rows/cols, formatting (font, size, bold/italic/underline, colour, fill, borders, alignment, wrap, merge), number formats (general/number/currency/percent/date/fraction/scientific/custom subset), freeze panes, find/replace, sort/filter, basic charts (column/bar/line/pie/scatter rendered from a range into a chart node), undo/redo, autosave.
- **Files:** `.xlsx` import/export through the OOXML adapter with shadow package; CSV import/export (existing `sheet/csv.ts`); PDF export. Differential testing vs LibreOffice headless where available (constitution 99.5% formula budget) — test harness task, with table-driven fixtures otherwise.
- **RTL:** sheet direction (RTL grid), Persian digit display mode, Jalali date formats (XL/AGENTS requirement).

### 5.6 Word / Flow editor (Office-like core)

- **Model:** `Document → Section → Block` where Block = paragraph/heading (1–3+)/list (bullet/numbered, multi-level)/table/image/page-break; paragraph attrs: style ref, align, line spacing, indents, spacing before/after, direction (LTR/RTL), keep-with-next; run marks: bold, italic, underline, strikethrough, colour, highlight, font family, size, super/subscript. Styles catalogue: Normal, Title, Heading 1–3, Quote, custom; "apply style" is the primary formatting path (WD-07).
- **Editing surface:** a model-first rich text surface. **Spike before building:** compare (a) custom `contentEditable` bound to the model via commands, (b) ProseMirror (MIT) bound to the UDM flow tree. Decision criteria: RTL/Farsi bidi + IME correctness, selection/caret stability, tables, undo integration, bundle size, license. The spike is one task; the outcome is recorded in an ADR. The existing `FlowEditor` contentEditable code is not extended blindly.
- **UI/behaviour (Core):** paged surface with page boundaries and margins, caret/selection (click, shift-click, word, paragraph, select-all), character formatting toolbar + keyboard (`Ctrl+B/I/U`, `Ctrl+Shift+C/V`, WD-19), paragraph alignment/lists, styles gallery, find/replace, spellcheck hook (browser-native initially), clipboard (cut/copy/paste with text-only option), page setup (paper size, orientation, margins, columns), headers/footers + page numbers, tables (insert, row/col ops, merge/split, borders/shading), images with basic wrapping, print preview/print, RTL/bidi with visual regression fixtures.
- **Later Advanced:** comments/threads (WD-21), track changes (WD-20), TOC (WD-22), footnotes (WD-23), navigation pane, themes, accessibility checker.
- **Files:** `.docx` open/save through `adapters-ooxml` (extend `docxPatch` from surgical helpers to a real import/export with shadow preservation of unknown parts), PDF export, Markdown export (existing `export/markdown.ts`).

### 5.7 PowerPoint / Slides editor (Office-like core)

- **Model:** `SlideDeck` backed by the UDM scene graph: slide = constrained top-level `frame`; layouts/placeholders (title, title+content, two-content, blank; PP-04); nodes text/shape/image/table/chart/group/pdf-page/ink share the whiteboard node kinds.
- **UI/behaviour (Core):** thumbnail pane (add, duplicate, delete, reorder, multi-select; PP-03), slide canvas with selection/resize/rotate/snap, in-place text editing with bullet levels and autofit, shape gallery + lines/connectors, pictures, tables, charts (report from a mini data sheet), themes (colours/fonts), slide size 16:9/4:3/custom, notes pane, slide show (`F5`, `Shift+F5`, next/prev, jump, black/white screen, end), presenter view (current/next slide, notes, timer), undo/redo, find/replace, export PDF/PNG, print handouts.
- **Later Advanced:** transitions (PP-21), animations + pane (PP-22), Morph (PP-23 — node-id interpolation on the shared scene graph), Slide Master (PP-24), comments, layout aids, outline view.
- **Whiteboard↔Deck:** board→deck and deck→board are model operations (decision #2); frames retain node ids so Morph is later a pure interpolation.
- **Files:** `.pptx` import/export via `adapters-ooxml/pptxPatch` + shadow package; PDF/image export.

### 5.8 Persistence, files and formats

- Extend workspace serialization (`src/lib/storage.ts`): authoring tab record stores kind + UDM JSON (or `.sci` parts: `udm.json` + `assets/*`) in IndexedDB; binary assets (images, raster cache excluded) go to a blob store keyed by hash. Versioned with a migration; loading a pre-change workspace must still work (tests with existing fixtures).
- Native disk save/open: `.sci` via `packSci/unpackSci` + `localStore`; `.docx/.xlsx/.pptx` via adapters + shadow package; `.pmbackup.json` includes authoring tabs for backup/export.
- Autosave uses the existing debounce/flush path and sets `dirty`; restore reconstructs object URLs / rasters lazily.
- No raster caches or transient selections are persisted; source references (tabId/pageId/url) plus node geometry are.

### 5.9 AI, compute, verification hooks (minimal, constitution-aligned)

- All mutation goes through the transaction/command channel, and AI output is accepted only as schema-validated `EditOp[]` → semantic validation → confirmation if destructive → applied as one transaction with provenance (structure only; providers stay stubs).
- Sheet recalc uses the compute DAG; computed values carry staleness metadata later.
- Any future AI-generated content stays labelled `unverified` unless a verifier passes; this design makes no AI capabilities claim.

## 6. Milestones and acceptance

Order can change after P2 if the user prefers another editor first; the default order is Whiteboard → Excel → Word → Slides because Whiteboard unblocks the PDF merge and shares the scene graph with Slides.

| # | Slice | Scope | Observable acceptance | Catalog IDs |
|---|---|---|---|---|
| P0 | Build hygiene | Fix the 3 `tsc` errors and the unterminated-string hack in `formula/engine.ts`; add a type-check script to CI/local gate | `npx tsc -b` clean; `npm test` all green; a test covers the string/IFERROR behavior | — |
| P1 | Unified shell & tabs | Tab kinds + per-tab view, authoring payload in workspace save/restore, File/New menu, command registry + ribbon base, `EditBus` + `HistoryPort`, autosave for board tabs | Create a board tab, draw, reload app → board restored with same nodes; undo/redo works after reload; existing PDF/MD workspaces restore unchanged (migration test) | WB-12, WB-13 |
| P2 | PDF ↔ whiteboard | PDF page node (raster + annotation overlay, cache), "Send to whiteboard", insert-pdf-page picker, move/resize/select page node, board→PNG/PDF export | From a PDF tab, "Send to whiteboard" puts the page (with its annotations) on a board; after reload it still renders (re-rasterized); export produces a viewable PDF | WB-10, WB-14 |
| P3 | Whiteboard core | Full tool set, palette, lasso, sticky, text, shapes, images, manipulation (resize/rotate/snap/z-order), backgrounds, templates, shortcuts, lock, ink beautify/shape recognition | Every Core WB item has a unit test + one manual acceptance script; 50k-node culling bench within budget | WB-02…WB-14, 15,16,18,19,22,25,28 |
| P4 | Excel core | Multi-sheet workbook, virtualized grid, navigation/selection keyboard model, formula bar/name box, fill handle, clipboard, formatting, number formats, formula expansion batches, sort/filter, freeze, find/replace, basic charts, undo, XLSX | Playwright-style/dom tests for grid + formula fixtures; recalc 100k cells ≤150 ms bench; XLSX round-trip fixture keeps unknown parts | XL-01…XL-21 |
| P5 | Word core | Rich flow model, editor surface (after spike), styles, character/paragraph formatting, lists, find/replace, page setup, headers/footers, tables, images, RTL/bidi + visual regression, DOCX | Fixture DOCX open → edit → save keeps shadow parts; RTL visual snapshots pass; keystroke→paint p95 ≤16 ms bench | WD-01…WD-19 |
| P6 | Slides core | Slide pane, layouts/placeholders, canvas object editing, text/bullets, shapes/pictures/tables/charts, themes, slide size, notes, slide show + presenter view, board↔deck operations, PPTX | Deck fixture round-trip; F5 show navigation tests; board→deck keeps node ids | PP-01…PP-20 |
| P7 | Advanced selection | Chosen Advanced items per app (e.g. XL-22 conditional formatting, WD-20/21 track changes/comments, PP-21…23, WB advanced), AI hook wiring, collab prep | Each chosen item has tests and a catalog checkbox update; parity report generated | selection |

Every task inside a milestone follows the constitution: 15–30 minutes, explicit input/output/dependency, numeric or observable acceptance, tests included, RTL impact stated, offline behaviour declared.

## 7. ADRs this design requires

- **ADR-0004** — Tab/document kinds and authoring payload in workspace persistence (extends `DocumentTab`; migration rules).
- **ADR-0005** — PDF page as a whiteboard scene node: coordinates, rasterization, annotation overlay, cache and source-missing behavior.
- **ADR-0006** — Edit transactions and history port: one undo per tab, `EditBus`, op-log; relation to ADR-0002 (Yjs/Loro choice).
- **ADR-0007** — Rich-text surface choice for Flow (custom contentEditable vs ProseMirror) — after the spike.
- **ADR-0008** — Sheet grid/rendering and formula-differential test strategy (virtualization, LibreOffice harness).
- Supporting: license-scan updates for any new dependency; catalog parity checklist file (`docs/authoring-core/reference/parity-checklist.md`) generated from the catalog IDs.

## 8. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Scope explosion ("as similar as possible" is unbounded) | Core-first gate from the catalog; each milestone is bounded by catalog IDs and tests; Advanced items selected explicitly with the user. |
| Breaking PDF-Master or losing existing workspaces | PDF/MD path untouched; restore migration tests with existing fixtures; new kinds opt-in; backup export includes authoring tabs. |
| Two sources of truth during transition | Any new authoring feature must read/write the tab's UDM through `EditBus`; React state is view state only; port editors by replacing their component state, not layering on top. |
| Legacy code duplication (renderer `SceneNode`, 3 history systems) | P1 deduplicates types and funnels authoring history through `HistoryPort`; PDF history migrates later. |
| CRDT choice undecided (ADR-0002) | `EditBus`/op-log interface isolates the CRDT library; existing `crdt/doc.ts` is the interim implementation; swap after spike. |
| RTL/Farsi and IME regressions | Bidi tests + Persian visual regression suite introduced from P5 (and for canvas text in P3); shaping via browser text APIs on Canvas2D / DOM, HarfBuzz WASM evaluated if canvas shaping falls short. |
| Performance budgets on large docs/canvases | Virtualization and culling designed in from the first grid/canvas milestone; benchmarks are acceptance gates, not afterthoughts. |
| Uncommitted local work (formula engine, whiteboard command surface) | P0 adopts/fixes it deliberately; no unrelated restructuring. |

## 9. Open questions for the user

1. **Editor order** after shell + PDF merge: default is Whiteboard → Excel → Word → Slides. Different priority?
2. **App chrome language:** English labels (current app style) with full Persian/RTL document support, or Persian RTL chrome for the whole app? Default: keep English chrome, documents fully RTL-capable.
3. **Old view-switcher chips** (`PDF Master / Word / Excel / Slides / Whiteboard`): replace with the tab/document model + New menu (default), or keep the chips as shortcuts to open a new document of that kind?
