# ADR-0002: CRDT Selection Spike (Loro vs Yjs)

- **Status:** Proposed
- **Date:** 2026-12-19
- **Owners:** Authoring Core
- **Related:** `AGENTS.md` decisions #1, #8; A0.6/A0.7 backlog

## Context

The constitution requires every human or AI change to be CRDT-native, undoable as a single unit, with mandatory history/provenance. The core must work local-first, merge offline edits without divergence, and support a Rust/WASM core-model path.

Two leading candidates are **Yjs** (mature JS ecosystem, broad bindings) and **Loro** (CRDTs with rich types, Rust-first with WASM/JS bindings). The choice affects bundle size, WASM boundary, undo semantics, rich-text/tree modeling, and long-term Rust core alignment.

## Decision

Run a time-boxed spike before locking the CRDT dependency.

Evaluation criteria (measurable):
- Convergence: concurrent edit fuzz tests produce identical state after merge/reload.
- Undo: single undo unit per human/AI transaction; inverse ops compose correctly.
- Data model fit: maps/lists/tree/text support for UDM nodes, fractional ordering, and stable ids.
- Runtime: WASM/JS integration cost, bundle/license footprint, memory on 10MB docs.
- Offline/local-first: snapshot/update log persistence and merge without server.
- License: compatible with distributed client policy (no GPL/AGPL/SSPL embed).

Spike output:
- Small prototype for both candidates over a minimal UDM node set.
- Bench numbers (merge, load, memory) and API ergonomics notes.
- Recommendation ADR update to `Accepted` with chosen library and pinned version.

## Consequences

### Positive
- Prevents locking a CRDT that fails undo/convergence or Rust/WASM constraints.
- Makes the decision evidence-based and auditable.

### Negative / Tradeoffs
- Short delay before A0.6/A0.7 implementation locks dependency.
- Prototype code may be throwaway.

### Follow-up
- Add convergence fuzz/property tests as a release gate.
- Record chosen CRDT version/license in lockfile and license scan baseline.

## License notes

- New dependencies introduced: spike-only candidates (verify before lock): `yjs` (MIT), `loro-crdt`/bindings (verify exact license at spike time).
- GPL/AGPL/SSPL in distributed client: none expected; verify before embedding.
- Compliance action: run `node scripts/license-scan.mjs` and legal review if license is ambiguous.
