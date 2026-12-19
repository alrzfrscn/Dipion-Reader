# Implementation Plan — PDF-Master × Whiteboard × Office-like Editors (P0–P2)

**Spec:** `docs/superpowers/specs/2026-12-19-pdf-whiteboard-office-integration-design.md`
**Catalog:** `docs/authoring-core/reference/ms-feature-catalog.md`
**Approved approach:** Hybrid — unify shell/tabs and PDF↔whiteboard first, then the four editors on a shared core.

**Goal (this plan):** P0 build hygiene, P1 unified shell & tabs (board/doc/sheet/deck as first-class tabs with autosave/restore/undo), P2 PDF↔whiteboard (page node + "Send to whiteboard" + board export). Later milestones P3–P7 are outlined at the end and get their own task-level plans.

**Tech stack:** React 19 + TypeScript 7 + Vite + zustand + Vitest/jsdom + IndexedDB (`src/lib/storage.ts`) + pdf.js/pdf-lib.

## Global constraints (from AGENTS.md)

- One UDM, four projections; no second source of truth.
- Every mutation goes through the tab's authoring transaction channel; a single undo step per human/AI action.
- Local-first/offline; RTL/Farsi day zero; no new dependencies without a license-checked Spike ADR.
- No task is done without a test or measurable check: `npm test` and `npx tsc -b` must pass.
- Commits per task, conventional messages.

## Conventions

- Tests live in `tests/authoring-core/*.test.ts(x)`.
- Existing uncommitted work in `formula/engine.ts`, `whiteboard/*` and their tests is adopted and finished, not discarded.
- `npm run typecheck` is added as a script alias for `tsc -b`.

---

## P0 — Build hygiene

### Task P0.1: Fix `formula/engine.ts` type errors and string scanner
**Files:** `src/authoring-core/formula/engine.ts`, `tests/authoring-core/formulaEngine.test.ts`, `package.json`
**Interfaces:** unchanged exports `evaluateFormula(formula, getCell): FormulaResult`.
**Steps:**
- [ ] Replace the `out = null as unknown as string` unterminated-string hack with a `closed` flag in the string tokenizer; `="abc` → `#ERROR!`, `="a""b"` → `a"b`.
- [ ] In `IFERROR` handle an array first arg as `#VALUE!` (takes fallback), resync tokens to the top-level comma on a parse error, and type `first` as `Value`.
- [ ] In `LEFT`/`RIGHT` read the optional count as `Value` via a local (`Array.isArray(count) ? throw : Number(count)`).
- [ ] Add tests: `=LEFT("hello", 2)`, `=RIGHT("hello",2)`, `=IFERROR(1/0, 7)`, `=IFERROR(5, 7)`, `="a""b"`, unterminated string.
- [ ] `npx tsc -b` and `npm test` pass. Add `"typecheck": "tsc -b"` to `package.json` scripts.
**Acceptance:** `npx tsc -b` exit 0; all tests green; new formula tests fail before the fix and pass after.

### Task P0.2: ADRs for the decisions this work locks
**Files:** create `docs/adr/0004-tab-kinds-and-authoring-payload.md`, `docs/adr/0005-pdf-page-scene-node.md`, `docs/adr/0006-edit-transactions-and-history.md`
**Steps:**
- [ ] ADR-0004: `DocumentTab.kind` + `authoring` payload, legacy derivation (`markdown` → markdown else pdf), persistence compatibility/migration.
- [ ] ADR-0005: world px = CSS px at zoom 1; `PX_PER_MM = 96/25.4`; page node `image` with `attrs.kind='pdf-page'`; raster bucket + annotation overlay; transient cache; source-missing placeholder; board→PDF via pdf-lib.
- [ ] ADR-0006: `AuthoringTx` (`applyTx` returns new UDM + inverse ops), per-tab history stack, `EditBus` interface; existing UDM/EditOp contracts stay canonical; CRDT library swap point (ADR-0002).
**Acceptance:** three ADR files with Status/Context/Decision/Consequences/License note; `git diff --check` clean.

---

## P1 — Unified shell & tabs

### Task P1.1: `DocumentTab` kinds and authoring payload
**Files:** `src/lib/types.ts`, `src/authoring-core/tabs/types.ts` (new), `tests/authoring-core/tab-kinds.test.ts` (new)
**Interfaces:**
```ts
export type TabKind = 'pdf' | 'markdown' | 'board' | 'doc' | 'sheet' | 'deck';
export type AuthoringKind = 'board' | 'doc' | 'sheet' | 'deck';
export interface AuthoringPayload {
  udm: UdmDocument;
  format?: 'sci' | 'docx' | 'xlsx' | 'pptx';
  shadow?: { packageHash: string; unknownParts: string[] };
}
// DocumentTab gains: kind?: TabKind; authoring?: AuthoringPayload;
export function tabKindOf(tab: DocumentTab): TabKind; // absent kind => markdown if markdown present else pdf
export function isAuthoringTab(tab: DocumentTab | null | undefined): tab is DocumentTab & { kind: AuthoringKind; authoring: AuthoringPayload };
export function createAuthoringTab(kind: AuthoringKind, title: string, udm: UdmDocument): DocumentTab;
export function createAuthoringUdm(kind: AuthoringKind, title: string): UdmDocument;
```
**Steps:**
- [ ] Test-first: `tabKindOf` legacy derivation, `createAuthoringTab` has 0 pages, `dirty: false`, valid UDM root + `documentId`, kind-specific payload root (board: scene root attrs.kind='board'; deck: root attrs.kind='deck' + one frame 960×540; sheet: attrs.kind='sheet'; doc: root attrs.kind='doc').
- [ ] Implement.
**Acceptance:** new tests pass; existing `DocumentTab` call sites compile.

### Task P1.2: Store support for authoring tabs + authoring history
**Files:** `src/stores/useDocStore.ts`, `src/authoring-core/tabs/history.ts` (new), `tests/authoring-core/authoring-history.test.ts` (new)
**Interfaces:**
```ts
// authoring history: per tab list of { past: UdmDocument[]; future: UdmDocument[] } capped at 40
// DocState additions:
newAuthoringTab(kind: AuthoringKind, title?: string): string; // creates, activates, returns id
updateAuthoringUdm(tabId: string, next: UdmDocument, opts?: { history?: boolean }): void; // sets dirty, pushes past
```
**Steps:**
- [ ] Test: create board tab → active, tab exists; `updateAuthoringUdm` marks dirty; `undo(tabId)` restores previous UDM; `redo(tabId)` reapplies; history capped at 40; undo/redo on authoring tabs does not touch PDF history.
- [ ] In `restore`: authoring tabs restored as-is (no pages synthesized, no PDF logic, `fileId` cleared, not native).
- [ ] In `pushHistory`/`undo`/`redo`: route authoring tabs to the UDM snapshot history. In `closeTab`: 0-page tabs handled; annotations check includes `tab.authoring` presence for `lastClosedTab`.
- [ ] In `duplicateTab`: authoring tab deep-cloned with new id, dirty true.
**Acceptance:** tests pass; existing `useDocStore.test.ts` unchanged and green.

### Task P1.3: Workspace persistence for authoring tabs
**Files:** `src/lib/storage.ts`, `tests/authoring-core/workspace-authoring.test.ts` (new)
**Steps:**
- [ ] Inspect `saveWorkspace/loadWorkspace` serialization (blob stripping). Ensure `tab.authoring` survives a save/load round trip (JSON structured clone; no blob keys added).
- [ ] Test with a fake `DocumentTab` authoring board, via the pure serialization helper (extract one if needed) or IndexedDB mock existing in tests. Also test legacy stored tabs (no kind) restore to pdf/markdown.
- [ ] Backup format `downloadWorkspaceBackup/parseWorkspaceBackup` keeps `authoring`.
**Acceptance:** round-trip equality of `kind` + `authoring.udm`; legacy fixtures restore unchanged.

### Task P1.4: EditBus / transaction helper (interim op-log)
**Files:** `src/authoring-core/core-model/applyEditOp.ts` (check existing), `src/authoring-core/shell/editBus.ts` (new), `tests/authoring-core/edit-bus.test.ts` (new)
**Interfaces:**
```ts
export interface EditOpLike { op: string; path: string; value?: unknown }
export interface AuthoringTxResult { udm: UdmDocument; inverse: EditOpLike[]; }
export function applyAuthoringOps(udm: UdmDocument, ops: EditOpLike[]): AuthoringTxResult;
export function createEditBus(get: () => UdmDocument, commit: (next: UdmDocument) => void): { dispatch(ops: EditOpLike[], opts?: { label?: string }): boolean };
```
**Steps:**
- [ ] First inspect existing `applyEditOp.ts` / `validateEditOp.ts`; reuse `applyEditOps` if it fits and return inverses; otherwise implement a minimal path-based set/delete over the UDM document JSON with inverse ops and structural validation (no mutation of input).
- [ ] Test: apply set value, apply second tx, invert both restores the original byte-equal JSON; invalid op rejected without commit.
**Acceptance:** tests green; `applyEditOps` contracts unchanged.

### Task P1.5: Per-tab document kind rendering in App
**Files:** `src/App.tsx`, `src/components/TabStrip` or existing tab strip (`TopBar`), `tests/authoring-core/app-tab-routing.test.tsx` (new)
**Steps:**
- [ ] Remove the global `view` state and chip row; render by `tabKindOf(activeTab)`:
  - pdf → existing workspace; markdown → existing markdown viewport; board → `WhiteboardEditor`; doc → `FlowEditor` (initial from tab UDM); sheet → `SheetGrid`; deck → `SlideEditor`.
- [ ] Add a "New" menu (in the existing TopBar/tab strip area) with "New Whiteboard / Document / Workbook / Presentation" calling `newAuthoringTab`.
- [ ] Hide PDF-only sidebars/toolbars for authoring kinds (minimal chrome for authoring views wrapped by the editor's own shell).
- [ ] Test: creating a board tab renders the whiteboard editor; switching to a PDF tab renders the PDF workspace; legacy PDF/MD tabs unaffected.
**Acceptance:** App-level tests pass; `tsc -b` clean.

### Task P1.6: Autosave round-trip for boards (App-level integration)
**Files:** `src/App.tsx` (uses existing autosave `tabs` subscribe), `tests/authoring-core/board-autosave.test.tsx` (new, jsdom + fake IndexedDB or mocked storage)
**Steps:**
- [ ] Ensure autosave subscribes to `tabs` and picks up authoring updates (already keyed on `tabs` reference).
- [ ] Test: new board tab → add shape via whiteboard editor → autosave triggered with tab present → restore returns board with node intact and undo history cleared (as with PDF restore).
**Acceptance:** test green.

---

## P2 — PDF ↔ whiteboard

### Task P2.1: Page-node geometry helpers
**Files:** `src/authoring-core/whiteboard/pdfPageNode.ts` (new), `tests/authoring-core/pdf-page-node.test.ts` (new)
**Interfaces:**
```ts
export const PX_PER_MM = 96 / 25.4;
export interface PdfPageNodeSource { tabId?: string; pageId?: string; pdfUrl: string; pageNumber: number; widthMm: number; heightMm: number; }
export function createPdfPageNode(source: PdfPageNodeSource, at: { x: number; y: number }): SceneNode; // type 'image', attrs.kind='pdf-page'
export function mmToWorld(mm: number): number; // mm * PX_PER_MM
export function worldToMm(px: number): number;
```
**Steps:** test-first bounds = mm×PX_PER_MM, attrs source+overlay, stable id; implement.
**Acceptance:** tests pass.

### Task P2.2: Rasterize PDF page + annotation overlay into an offscreen canvas
**Files:** `src/authoring-core/whiteboard/pdfRaster.ts` (new), `tests/authoring-core/pdf-raster.test.ts` (new, mocked `renderPdfPage` + annotation painter)
**Interfaces:**
```ts
export interface RasterRequest { pdfUrl: string; pageNumber: number; widthPx: number; heightPx: number; quality: number; annotations: Annotation[]; }
export function rasterKey(r: Pick<RasterRequest,'pdfUrl'|'pageNumber'|'widthPx'>): string;
export async function rasterizePage(r: RasterRequest, deps?): Promise<HTMLCanvasElement>;
```
**Steps:** test-first key; annotation overlay draws pen/marker/shape/stamp/text via existing geometry/ink helpers (`src/lib/ink.ts`); cache Map keyed by rasterKey; missing source → returns null and no throw. Implement with `renderPdfPage` from `src/lib/pdfEngine.ts`.
**Acceptance:** mocked test verifies call args and cache hit; failure path returns null.

### Task P2.3: Renderer draws `image` nodes (pdf-page bitmap + placeholder)
**Files:** `src/authoring-core/renderer/canvasRenderer.ts`, `tests/authoring-core/canvas-renderer-image.test.ts` (new)
**Steps:**
- [ ] Deduplicate scene types: import `SceneNode/SceneGraph` from `scene-graph` instead of local copies (keep `CanvasLike` local).
- [ ] Add bitmap registry: `registerBitmap(key, canvas)` / `unregisterBitmap(key)`; renderer draws `type: 'image'` nodes with `attrs.rasterKey` within bounds; missing bitmap → neutral placeholder rect with page label.
- [ ] Tests: fake ctx records drawImage/rect calls.
**Acceptance:** existing renderer tests pass + new ones.

### Task P2.4: "Send to whiteboard" from the PDF workspace
**Files:** `src/stores/useDocStore.ts` (add `sendPageToWhiteboard(tabId, pageIndex, boardTabId?)`), `src/components/Sidebar.tsx` or PDF context menu/page toolbar, `src/authoring-core/whiteboard/WhiteboardEditor.tsx` (new wrapper), tests
**Steps:**
- [ ] Action: create (or append to an existing board tab) a board UDM with the page node centred near the board origin; mark board dirty; activate board tab; source PDF tab untouched.
- [ ] UI entry: page thumbnail/context-menu item "Send to whiteboard" in the PDF workspace.
- [ ] Whiteboard renders the page node: triggers `rasterizePage` with source tab page annotations, registers bitmap, redraws; re-rasterizes after restore (source PDF tab must exist in tabs; if missing show placeholder).
- [ ] Test store action + component raster request with mocks.
**Acceptance:** from a PDF tab, "Send to whiteboard" opens a board tab containing an `image`/`pdf-page` node referencing the page; after reload (store save/restore round-trip) node still exists.

### Task P2.5: Board export to PNG / SVG / PDF
**Files:** `src/authoring-core/whiteboard/export.ts` (new), `tests/authoring-core/board-export.test.ts` (new)
**Steps:**
- [ ] Compute scene bounds; render scene into offscreen canvas (PNG data URL) or SVG string (shapes/text/ink; raster bitmaps embedded where available); PDF via pdf-lib: embed PNG page into a one-page PDF sized to bounds at 96 DPI.
- [ ] Tests: bounds with nodes; SVG contains shape/text; PNG path calls renderScene; PDF bytes start with `%PDF-`.
**Acceptance:** tests green; export buttons in board shell.

---

## P3–P7 (outline; each gets its own task-level plan after P2 acceptance)

- **P3 Whiteboard core** (WB-01…WB-14, 15,16,18,19,22,25,28): pens/highlighter/eraser/lasso, sticky/text/shapes/images, selection move/resize/rotate/snap/z-order, backgrounds/templates/shortcuts/lock, ink beautification + shape recognition, sticky editing overlay, toolbars/panels, perf harness (50k nodes).
- **P4 Sheet core** (XL-01…XL-21): multi-sheet model, virtualized grid, selection/keyboard model, formula bar/name box, fill handle, clipboard, formatting, number formats, formula batches, sort/filter/freeze/find-replace/charts, recalc bench, XLSX round-trip.
- **P5 Flow core** (WD-01…WD-19): rich flow model + styles, editor-surface spike (ADR-0007), pages/margins/tables/images/headers/footers, RTL/bidi visual regression, DOCX shadow round-trip.
- **P6 Slides core** (PP-01…PP-20): thumbnail pane, layouts/placeholders, canvas object editing, text/bullets, shapes/pictures/tables/charts, themes, notes, slide show/presenter, board↔deck ops, PPTX.
- **P7 Advanced selection**: chosen Advanced IDs (e.g. XL-22, WD-20/21, PP-21…23), AI hook wiring through validated `EditOp[]`, parity checklist.
