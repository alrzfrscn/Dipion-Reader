# ADR-0006: Edit Transactions and History Port

- **Status:** Accepted
- **Date:** 2026-12-19
- **Owners:** Authoring Core
- **Related:** `AGENTS.md` decisions #4, #5, #8; `contracts/editop.schema.json`, `src/authoring-core/core-model/applyEditOp.ts`, `docs/adr/0002-crdt-selection-spike.md`

## Context

The app has three disjoint undo systems: `useDocStore` page snapshots (PDF/Markdown), the whiteboard reducer's unbounded `past/future`, and an unused CRDT op-log (`src/authoring-core/crdt/doc.ts`). The constitution requires every human or AI change to be a CRDT-native, single undo unit with history/provenance. AI mutations must arrive as validated `EditOp[]` and never as free text.

## Decision

1. All authoring mutations go through one transaction helper: `applyAuthoringOps(udm, ops) → { udm, inverse }` (pure, immutable). `EditBus` wraps it with a getter and a commit callback and rejects invalid ops without committing.
2. `useDocStore.updateAuthoringUdm(tabId, next, { history: true })` is the single history port for authoring tabs: it pushes the previous UDM onto that tab's stack (limit 40), marks the tab dirty, and clears redo. `undo(tabId)`/`redo(tabId)` route authoring tabs to this stack; PDF/Markdown paths remain unchanged for now.
3. AI proposals remain `EditOp[]` and must pass `validateEditOp`/`validateEditOps` (existing) before reaching the same edit channel; each accepted batch is one history entry and records provenance.
4. The op-log in `crdt/doc.ts` is the interim record; the CRDT library decision from ADR-0002 remains a swap point behind the same history port. No second canonical store is introduced.
5. Editors keep view-only state (hover, drag previews, selection) outside the UDM; document state is always read from the tab's UDM.

## Consequences

### Positive

- Undo/redo works consistently after reload (restore clears history, as with PDF).
- One path for human UI and future validated AI edits.

### Negative / Tradeoffs

- Snapshot-per-UDM is memory-heavy for large sheets/canvases; later replace with inverse-op or CRDT history behind the same `HistoryPort` API.
- PDF/Markdown history migration is deferred; cross-view operations are transactions on the target tab only.

### Follow-up

- Wire `validateEditOp` + provenance into the AI Gateway path.
- Replace snapshot stack with op-log/CRDT history after ADR-0002 spike.
