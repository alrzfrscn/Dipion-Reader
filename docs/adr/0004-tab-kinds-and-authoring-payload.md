# ADR-0004: Tab Kinds and Authoring Payload

- **Status:** Accepted
- **Date:** 2026-12-19
- **Owners:** Authoring Core
- **Related:** `AGENTS.md` decisions #1, #7, #8; `docs/superpowers/specs/2026-12-19-pdf-whiteboard-office-integration-design.md` §5.1, §5.8; `docs/adr/0001-udm-single-source-of-truth.md`

## Context

PDF-Master models a tab as `DocumentTab` (`src/lib/types.ts`) with PDF pages or a Markdown payload. The authoring views (Flow, Sheet, Slides, Whiteboard) were mounted through a global `view` state, so their state lived in component `useState`, was not persisted, and had no shared undo. The four authoring documents must become first-class tabs without breaking existing PDF/Markdown workspaces.

## Decision

1. Extend `DocumentTab` with optional `kind?: 'pdf' | 'markdown' | 'board' | 'doc' | 'sheet' | 'deck'` and `authoring?: AuthoringPayload`.
2. Legacy tabs without `kind` keep the existing derivation: `markdown` present → `markdown`, otherwise `pdf`. Existing IndexedDB records and `.pmbackup.json` restore unchanged.
3. Authoring tabs (`board`, `doc`, `sheet`, `deck`) carry `authoring: { udm: UdmDocument; format?: 'sci' | 'docx' | 'xlsx' | 'pptx'; shadow?: { packageHash: string; unknownParts: string[] } }`. The UDM is the only editable source of truth (ADR-0001); `pages` is empty and PDF fields stay absent.
4. The active tab's `kind` selects the workspace rendered by `App.tsx`; the global view chip state is removed. A New menu creates authoring tabs.
5. Workspace persistence stores `kind` + `authoring` JSON in the existing per-tab IndexedDB record. Binary assets (not UDM JSON) are excluded from this record and stored separately later. Transient state (selection, raster caches, camera) is not persisted.
6. Authoring history is stored per tab in `useDocStore` as UDM snapshots (limit 40); PDF/Markdown history paths are untouched.

## Consequences

### Positive

- PDF, Markdown, Whiteboard, Doc, Sheet and Deck share one tab strip, autosave, restore, dirty state and titles.
- Removing the global view switch eliminates the "five separate apps" state.

### Negative / Tradeoffs

- `DocumentTab` becomes a discriminated union in practice without TS narrowing; `tabKindOf` and `isAuthoringTab` guards are mandatory at call sites.
- Authoring UDM JSON in IndexedDB duplicates data if a `.sci` file is also saved; the tab record is the workspace working copy, files are explicit exports.

### Follow-up

- Asset blob store keyed by hash for images/embedded files.
- `.sci` open/save wiring through `packSci`/`unpackSci`.
