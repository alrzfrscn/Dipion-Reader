# Phase 24 — Native In-Place Save & Bulletproof Editable PDF Export

Two user-visible failures drove this phase: a PDF saved from the app looked empty (or lost its annotations) when reopened, and `Ctrl+S` opened a Windows Explorer "Save As" dialog instead of saving in place.

## Root causes found

| # | Symptom | Root cause |
|---|---------|------------|
| 1 | Saved PDF shows no annotations in Acrobat / Chrome / Edge / phone viewers, and the sheet can look blank | `exportPdf` in `src/lib/pdfEngine.ts` had `if (!flatten) continue;` before the annotation loop: an **editable** export copied the pages and wrote the sidecar, but never painted a single annotation into the PDF. The ink existed only inside the `PDFMasterAnnotations` catalog string, which only this app understands. Any other viewer — or any tool that rewrites the catalog — sees a bare page. |
| 2 | Ink disappeared permanently after a reopen | The sidecar is a `PDFString` on the document catalog. A file round-tripped through another editor, a print driver, or an "optimizer" loses that key silently. Since no ink was baked into the page, nothing remained. |
| 3 | Paper pages were blank white outside the app | The grid/paper background was drawn, but the annotations on top of it were skipped by the same `if (!flatten) continue;`. |
| 4 | `Ctrl+S` always opened Explorer's Save As | `save.ts` could only write without a dialog through `saveHandles`, an **in-memory** `Map` keyed by tab id. Nothing ever put a handle into it: every open path used `<input type="file">`, which yields a `File` with no writable target, and WebView2 has no `showSaveFilePicker`. With no handle, `writeFile` fell back to `downloadPdf` → `<a download>` → WebView2's download manager → Explorer Save As, on every save. |
| 5 | Saving never updated the file the user opened | `src-tauri/src/main.rs` returned `StartupPdf { name, base64 }` for an Explorer launch and threw the path away. The frontend had no path field at all (`DocumentTab` had no `filePath`), so an in-place write was impossible even in the desktop shell. |
| 6 | "Saved" file looked empty on reopen | Combined effect of 4 and 5: `Ctrl+S` wrote a **new** file to Downloads/Desktop while the user kept reopening the original, never-updated path — which, per cause 1, had no visible ink either. |
| 7 | A save could silently write a truncated/blank file | `exportPdf` returned whatever `pdf.save()` produced with no sanity check, and the desktop path wrote through the download manager. |

## Design of the fix

### Editable exports bake their ink, then strip it on reopen

The old design was "sidecar only, never draw". That keeps reopening lossless but makes the file useless everywhere else. The new design is "draw it, tag it, strip it":

1. Before drawing on a copied source page, record `contentStreamCount(page)` — `/Contents` may be a single ref, an array, or missing. This is the page's **original** content.
2. Draw every annotation (pen, marker, shape, stamp, text, formula) exactly as flattened export already did.
3. Wrap the stream pdf-lib just created in a marked-content block `/PDFMasterInk BMC … EMC`, so the ink is identifiable by any PDF tool.
4. Write a **v2 sidecar** that records, per page, `sourceKind: "pdf" | "paper"` and — for PDF pages — `cleanStreamCount` plus the new 1-based `pdfPageIndex`.

On reopen the app strips that stream again, so the live `AnnotationLayer` draws the ink and it stays editable:

- `stripBakedInkStreams(bytes, sidecar)` loads the file with pdf-lib, keeps only the first `cleanStreamCount` `/Contents` entries per PDF-backed page (deleting `/Contents` when it was 0, writing a single ref when 1, an array otherwise), and saves with `useObjectStreams: false`. If nothing needed stripping it returns the original bytes untouched.
- Stripping is driven by the recorded count, **not** by parsing the tag, so it is exact even if a viewer re-serialized the page.
- `tab.pdf.bytes` is always the **clean** bytes, never the baked ones. Every subsequent export starts from the original content, so an unlimited number of save → close → reopen → edit → save cycles cannot duplicate or lose ink.
- Paper pages are stored with `sourceKind: "paper"` and no `pdfPageIndex`. Their grid and annotations are baked so external viewers see the full sheet; on reopen `mergeSidecarPages` returns `pdf: undefined`, so the app restores a crisp parametric page instead of the raster copy.
- v1 sidecars still decode (`version: 1` with no `sourceKind` falls back to "no `pdfPageIndex` means paper").

### Ctrl+S writes in place; Save As asks; flattened never touches the editable path

| Platform | In-place target | Save As |
|----------|-----------------|---------|
| Desktop (Tauri) | `DocumentTab.filePath` (real disk path), written by the new `write_file_atomic` | `pick_save_file` always runs |
| Chromium browser | `FileSystemFileHandle` remembered from `showOpenFilePicker`, keyed `${tabId}:editable` / `${tabId}:markdown` | `showSaveFilePicker` always runs |
| Other browsers | no in-place target; one name prompt then a download | prompt |

- Opening a file now goes through `pickAndOpenDocuments` → desktop native picker (path preserved) → `showOpenFilePicker` (handle cached) → hidden `<input type="file">` (last resort).
- An Explorer-launched file keeps its path: `get_startup_pdf` returns `{ path, name, base64 }` and the tab stores it.
- `filePath` lives on the tab, is written to the per-tab IndexedDB record, and survives a restart. (Imported `.pmbackup` files deliberately drop it, so a backup from another machine cannot make `Ctrl+S` overwrite a same-named local file.)
- Flattened exports keep their own native target in a module map keyed `${tabId}:flattened`; they never read or write `tab.filePath`.
- After a successful save the store is updated with the new path and `flushAutosave()` commits the pending workspace to IndexedDB immediately, so closing 100 ms later loses nothing.
- `exportPdf` now refuses to hand back a corrupt file: the output must be > 100 bytes and start with `%PDF-`.

## Changes by file

### `src/lib/pdfEngine.ts`
- `SerializedPage` gains `sourceKind` and `cleanStreamCount`; `SerializedDocument` gains `version: 1 | 2` and `bakedInkStream`; `decodeSidecar` accepts both versions.
- New `contentStreamCount(page)`, `markInkStream(pdf, page, before)` and exported `stripBakedInkStreams(bytes, sidecar)`.
- `exportPdf`: rejects a document with no pages, always draws annotations (not only when flattening), pre-embeds stamp images for both modes, records a `PageTrace` per page, marks the ink stream for PDF-backed editable pages, writes the v2 sidecar, and runs the integrity gate.
- `serializedFromInput` writes `sourceKind` + `cleanStreamCount` and `pdfPageIndex: index + 1` only for PDF pages.
- `mergeSidecarPages` prefers `sourceKind` and keeps the v1 heuristic as fallback.

### `src/lib/save.ts`
- `SaveFileHandle` is exported so an opened file's handle can be remembered.
- `writeFile` now takes a `WriteTarget` object and returns `{ saved, path }`; resolution order is cached handle → native path/dialog → `showSaveFilePicker` → download.
- `rememberSaveHandle` / `clearSaveHandle` (also clears flattened native targets), `setAutosaveFlush` / `flushAutosave`.
- `saveActiveDocument` and `saveMarkdownDocument` update `filePath` from the native result, remember the flattened target separately, and flush autosave on success. The File menu's single Save entry delegates to `saveMarkdownDocument` for a Markdown tab, so it can no longer export a 0-page PDF.

### `src/lib/nativeFiles.ts` (new)
Thin `invoke` bridge guarded by `__TAURI_INTERNALS__.invoke`: `nativeStartupFile`, `nativeBootQuery`, `nativePickOpenFiles`, `nativePickSaveFile`, `nativeWriteFile`.

### `src/lib/openFiles.ts` (new)
Single open entry point for the workspace, the Open menu, the file menu and drag-and-drop: native picker, then `showOpenFilePicker` (clean `AbortError` handling, handle cached for in-place saves), then the hidden input.

### `src/lib/types.ts`
`DocumentTab.filePath?: string`.

### `src/stores/useDocStore.ts`
- `openPdfBytes(bytes, name, filePath?, handle?)`: loads the sidecar, strips baked ink when v2, renders the clean bytes with pdf.js, stores the clean bytes, sets `filePath`, and caches an opened handle.
- `openPdfFile` / `openMarkdownFile` / `openMarkdownText` forward the path and handle; new `setFilePath`.

### `src/lib/storage.ts`
`sanitizeTab` (backup import only) drops `filePath`; IndexedDB autosave keeps it.

### `src/App.tsx`
- Startup file goes through `nativeStartupFile` and keeps its path; boot query through `nativeBootQuery`.
- Autosave `flush` returns a promise and is registered with `setAutosaveFlush` (unregistered on unmount).
- `Ctrl+O` and the hidden input use `pickAndOpenDocuments` / `openDocumentFile`.

### `src/components/TopBar.tsx`, `EmptyWorkspace.tsx`, `NewDocumentModal.tsx`
All open surfaces use `pickAndOpenDocuments` / `openDocumentFile` instead of clicking `#pm-pdf-input` directly, so the desktop path and the browser handle are never skipped.

### `src-tauri/src/main.rs`
- `NativeFile { path, name, base64 }`; `get_startup_pdf` returns it (path preserved).
- New commands: `pick_open_files`, `pick_save_file(default_name, kind)`, `read_file_bytes(path)`, `write_file_atomic(path, base64)`.
- `write_file_atomic`: base64 decode, empty-payload guard, write to `<path>.pdfmaster.tmp`, `flush` + `sync_all`, length verification, then `rename` over the target (atomic replace on Windows); the temp file is removed on any failure.
- The hand-rolled base64 encoder is replaced by the `base64` crate.

### `src-tauri/Cargo.toml`
`rfd = { version = "0.17", default-features = false }` (Windows COM picker, no extra platform deps) and `base64 = "0.21"` (already in the lock file). No Tauri dialog plugin, no capability changes.

## Tests added

`src/lib/pdfEngine.test.ts`
- **Bakes editable ink into one marked stream that a reopen strips** — a 2-page source PDF; page 1 annotated, page 2 not. Asserts v2 sidecar with `sourceKind`/`cleanStreamCount`, the last `/Contents` stream contains `/PDFMasterInk BMC`, the unannotated page gains nothing, and stripping returns each page to exactly its original stream count.
- **Round-trips a mixed document through save, reopen, edit and re-save** — 2-page real PDF + one paper page, with Pen, Marker, Shape and Persian text (`بیوشیمی کلیه`). Saves, strips, rebuilds pages the way `openPdfBytes` does, verifies the paper page is parametric again, edits page 1, re-saves, and asserts identical stream counts, preserved annotation ids and no ink accumulation.
- **Restores a saved paper page as a crisp parametric page** — paper template, rotation, annotation survival, and baked content in the file.
- **Refuses to export a document with no pages** — the last route to a valid-but-blank PDF is closed.

`src/lib/save.test.ts`
- **Overwrites the opened file in place in the desktop shell** — one `write_file_atomic` call, zero `pick_save_file`; then Save As asks once and remembers the new path.
- **Saves through the handle remembered when the file was opened** — zero `showSaveFilePicker` calls.
- **Never writes a flattened export over the editable path** — editable path, then a separate flattened target reused on the second export; `tab.filePath` unchanged.

`src/lib/save.test.ts` / `pdfEngine.test.ts` existing expectations updated where the behaviour intentionally changed (`never bakes annotations into an editable export` → the marked-stream test above).

## Verification

```
npx tsc -b                                        → exit 0
npm test                                          → 22 files, 201 tests passed
npm run build                                     → built in 2.44s, 0 errors
cargo check --manifest-path src-tauri/Cargo.toml  → exit 0, Finished, 0 warnings
```

## Known limits

- A browser that lacks both `showOpenFilePicker` and a native shell cannot persist a writable target; after a reload the first save prompts once. Handles are not persisted to IndexedDB.
- A file dropped onto the window in the desktop shell has no path (HTML5 drop gives no filesystem path), so its first `Ctrl+S` asks once.
- Stripping re-serializes the PDF with pdf-lib on open. This is what guarantees the clean source; very large files pay a one-time re-save on open.
- `markInkStream` reads pdf-lib's private `operators` field (documented with a `shortcut:` comment) because `PDFContentStream` exposes no public prepend.
