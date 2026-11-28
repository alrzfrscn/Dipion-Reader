# Phase 25 — Original Page Content No Longer Destroyed on Save; Save Toast Restored

The screenshot bug: after highlighting Page 4 of a real PDF, `Ctrl+S`, close and reopen, Page 4 was **blank white** while Page 5 (unannotated) was intact. The sidecar highlighter came back, but the page's original content was physically gone from `/Contents`.

## Root cause 1 — `pdf-lib` wraps `/Contents` before appending ink

Confirmed in `node_modules/pdf-lib/cjs/core/structures/PDFPageLeaf.js`:

```js
normalize() {
  const contentsRef = this.get(PDFName.of('Contents'));
  const contents = this.context.lookup(contentsRef);
  if (contents instanceof PDFStream) this.set(PDFName.of('Contents'), context.obj([contentsRef]));
  if (this.autoNormalizeCTM) this.wrapContentStreams(pushGraphicsState, popGraphicsState);
  ...
}
```

So the first draw on a copied real page turns `/Contents` into:

| index | stream |
|-------|--------|
| 0 | `q` (pdf-lib's pushed graphics state — empty) |
| 1 | **the original PDF page content** |
| 2 | `Q` |
| 3 | the new `/PDFMasterInk BMC … EMC` stream |

`exportPdf` recorded `cleanStreamCount = 1` *before* drawing, and the old `stripBakedInkStreams` kept `slice(0, 1)` — i.e. **only `q`** — deleting index 1, the entire original page. Page 5 was untouched because it had no annotations and was never wrapped.

## Root cause 2 — `markInkStream` missed indirect `/Contents` arrays

`markInkStream` (and `contentStreamCount`) used `page.node.get(PDFName.of("Contents"))`. For a real PDF that stores `/Contents` as an **indirect array** (`/Contents 12 0 R` where `12 0 R` is `[7 0 R 8 0 R]`), `get` returns a `PDFRef`, not a `PDFArray`. `normalize()` does not convert an indirect array, so the marker was silently skipped and the ink stream was never tagged. Real multi-stream PDFs (Word/LaTeX/optimizer output) hit exactly this path.

Phase 24's test only compared stream **counts** after stripping, so keeping `[q]` looked "correct".

## Fix — marker-based stripping, never index truncation

`src/lib/pdfEngine.ts`:

- `contentStreamCount` / `contentStreamEntries` now use `page.node.Contents()`, which resolves an indirect `/Contents` array (and keep the raw refs for writing back).
- `markInkStream` resolves the array the same way, so the last (ink) stream is tagged even for indirect arrays. It handles `PDFContentStream` (the normal case, by prepending `BMC`/appending `EMC`) and defensively wraps a `PDFRawStream` by re-emitting its decoded bytes inside `/PDFMasterInk BMC … EMC`.
- `stripBakedInkStreams` no longer slices. For every PDF-backed page it:
  1. reads each `/Contents` entry,
  2. decodes it (`PDFContentStream.getUnencodedContents()` or `decodePDFRawStream(...).decode()`),
  3. drops **only** entries whose decoded bytes contain `/PDFMasterInk`,
  4. keeps every other stream (`q`, original content, `Q`) byte-for-byte,
  5. never blanks a page: if every entry was marked while `cleanStreamCount > 0`, stripping for that page is aborted; an unreadable stream is always kept.
- An unmarked file (e.g. saved by the buggy build) is left untouched — no duplicate ink is removed, but nothing is ever deleted.

## Root cause 3 — the save confirmation was behind the autosave flush

`saveActiveDocument` set `"Saved <name>"` **after** `await flushAutosave()`. That flush writes the workspace (including the PDF bytes) to IndexedDB; when it is slow or never completes, the toast never appears and `saving` stays `true`, so every later `Ctrl+S` returns early at `if (ui.saving) return` with **no feedback at all**. The toast was also `z-[60]` (below the top bar / palette layers) and 3.4 s.

Fix:

- `save.ts` sets the toast **immediately** after the write, resets `saving` in `finally`, then flushes autosave in the background of the same call. Success: `Saved <file>` in place, `Saved to <path>` for Save As / flattened. Cancel: `Save cancelled`. Failure: `Save failed: <reason>` (never silent).
- Markdown saves get the same treatment (`Saving Markdown…`, `Saved <file>`, `Save failed: …`).
- `App.tsx` toast is now `z-[160]` and stays `3.5 s`.
- `src-tauri/src/main.rs` `write_file_atomic`: returns `Ok(bytes.len() as u64)` (or a clear `Err`), retries the Windows rename 6× at 40 ms for a briefly locked target, then falls back to a direct `truncate` write of the already-validated, `sync_all`-ed temp bytes and verifies the final length.
- `nativeFiles.ts` `nativeWriteFile` returns the confirmed byte count.

## Tests

`src/lib/pdfEngine.test.ts`:

- **keeps original page content when stripping baked ink** — 2-page source with literal text `ORIGINAL ANATOMY PAGE 1/2`, `/Contents` stored as an **indirect array**, saved and reloaded (real `PDFRawStream`s), Page 1 annotated, Page 2 untouched. Asserts:
  - baked Page 1 contains the text **and** `/PDFMasterInk`; Page 2 has no marker;
  - after `stripBakedInkStreams`, Page 1 **still contains `ORIGINAL ANATOMY PAGE 1`** and no marker; Page 2 keeps its text;
  - a **second** save + strip cycle still contains the text.
- Existing "bakes editable ink…" test now decodes the surviving streams and asserts the original operators remain.
- Existing round-trip test now asserts exactly one `/PDFMasterInk` block per annotated page (no ink accumulation); `cleanStreamCount` is `3` because the preserved `q`/`Q` wrappers are kept by design.

`src/lib/save.test.ts`:

- **confirms a completed save with a visible toast** — `useUIStore.getState().toast === "Saved Toast test.pdf"` and `saving === false`.
- **reports a failed save instead of staying silent** — `toast` starts with `Save failed: `.

## Verification

```
npx tsc -b                                        → exit 0
npm test                                          → 22 files, 204 tests passed
npm run build                                     → built in 3.17s
cargo check --manifest-path src-tauri/Cargo.toml  → Finished dev profile, 0 warnings
```

## Known limits

- Files saved by the Phase 24 build on pages with an indirect `/Contents` array carry unmarked ink; they will not be stripped on reopen (duplicate ink), but their original content is now safe. Re-saving from the clean source fixes them.
- Every save cycle adds pdf-lib's `q`/`Q` wrappers around the original streams (two streams per cycle). Harmless, but the count grows; the ink itself never duplicates.
- Stripping decodes every content stream of every PDF page on open; one-time cost proportional to document size.
