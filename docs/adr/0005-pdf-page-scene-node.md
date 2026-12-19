# ADR-0005: PDF Page as a Scene Node

- **Status:** Accepted
- **Date:** 2026-12-19
- **Owners:** Authoring Core
- **Related:** `AGENTS.md` decisions #2, #6, #7; existing `src/lib/raster.ts`, `src/lib/pdfEngine.ts`; design doc §5.3

## Context

PDF-Master renders pages with pdf.js (`renderPdfPage` in `src/lib/pdfEngine.ts`) and stores annotations in page-local millimetres (`Annotation` in `src/lib/annotationTypes.ts`). The whiteboard uses a world-space scene graph in CSS pixels. To merge the two without a second source of truth, a PDF page must be placeable on a board as an object and survive workspace save/restore.

## Decision

1. Unit bridge: world unit = CSS px at zoom 1; `PX_PER_MM = 96 / 25.4`. Page node bounds = `widthMm * PX_PER_MM` × `heightMm * PX_PER_MM`, optionally scaled uniformly. Annotation mm → world is a pure scale.
2. Node representation: existing scene node type `image`, `attrs.kind = 'pdf-page'`, `attrs.source = { tabId, pageId, pdfUrl, pageNumber, widthMm, heightMm }`, `attrs.overlay = 'annotations'`; `bounds` in world px.
3. Rasterization is derived, never persisted: `rasterizePage` calls `renderPdfPage` into an offscreen canvas at a bucketed pixel width (quality bucket) and paints the source page's current annotations on top with the existing ink/geometry helpers. Cache key: `pdfUrl|pageNumber|pixelWidthBucket`; cache is in-memory only.
4. Restore: the board stores only the source reference and geometry. On render, if the source PDF tab/page exists the page is re-rasterized; if not, a neutral placeholder is drawn. No crash and no data loss.
5. "Send to whiteboard" is a board-side transaction: it creates or appends to a board tab and leaves the source PDF tab and its history untouched. Reverse ("apply ink to PDF") is an explicit later transaction on the PDF tab.
6. Board → PDF export uses `pdf-lib` on an offscreen render of the board bounds; it does not mutate the source PDF.
7. Raster cache and image bitmaps are registered with the renderer (registry API), keeping `Canvas2D` as baseline; WebGPU is not required.

## Consequences

### Positive

- PDF pages become movable/scalable board objects with annotations intact.
- No duplicate persistence format for raster data; restore is deterministic.

### Negative / Tradeoffs

- First render after restore re-rasterizes; a missing source tab shows a placeholder.
- Board edits on a page node do not modify PDF annotations until the reverse operation is designed.

### Follow-up

- "Apply ink to source PDF" transaction (world → page-local mm).
- Thumbnail drag-and-drop from the PDF sidebar.
