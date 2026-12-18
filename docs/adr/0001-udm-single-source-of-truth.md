# ADR-0001: UDM as Single Source of Truth

- **Status:** Accepted
- **Date:** 2026-12-19
- **Owners:** Authoring Core
- **Related:** `AGENTS.md` decisions #1, #2, #3, #8, #9; `contracts/udm.schema.json`

## Context

The product ships four projections (Word/Flow, Excel/Sheet, PowerPoint/Slides, Scientific Whiteboard) and must support all sciences on one core. Without a single canonical model, projections drift, round-tripping becomes lossy in unpredictable ways, undo/provenance diverges, and AI/compute cannot target a stable structure.

The constitution requires: one model/four projections; Slide as constrained frame on infinite canvas; OOXML never native; CRDT-native undoable changes; computation as first-class document citizen.

## Decision

Adopt a single **Universal Document Model (UDM)** as the only editable source of truth.

- UDM layers: L1 Flow Tree, L2 Scene Graph, L3 Compute Graph, L4 Provenance.
- Native state is UDM + CRDT update log. Foreign file bytes are shadow source for round-trip fidelity, not editable truth.
- Every node has stable ULID id, fractional index, typed attrs, optional semantic payload, optional provenance.
- Adapters map UDM to/from DOCX/XLSX/PPTX/PDF/ODF/LaTeX/MD/Notebook. Adapters are lossy-aware and never authoritative.
- On save to foreign formats: patch understood nodes surgically; preserve `understood:false` nodes byte-for-byte.
- Features must not create a second source of truth (no projection-local canonical state).

## Consequences

### Positive
- One undo/provenance/AI/compute target across all projections.
- Whiteboard↔Slides becomes a model operation (frame over scene graph), not export.
- Deterministic validation and differential testing can target one model.

### Negative / Tradeoffs
- Higher upfront schema/contract discipline.
- Adapters must carry fidelity metadata and shadow-package complexity.
- Some foreign-format features require explicit `understood:false` passthrough until modeled.

### Follow-up
- Keep `contracts/udm.schema.json` as the canonical contract; update with ADR when behavior changes.
- Add adapter fidelity budget and corpus reports before format-support releases.

## License notes

- New dependencies introduced: none (decision only).
- GPL/AGPL/SSPL in distributed client: none.
- Compliance action: CI license scan required for future implementation dependencies.
