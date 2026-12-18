# Authoring Core Status (A0-A8)

This status is evidence-based. "Done" means implemented and tested in this repo.

## Done (foundation, tested)
- [x] AGENTS/constitution applied (root + docs).
- [x] Contracts: UDM, EditOp, Layout OpenAPI, examples.
- [x] Contract validation tests (Ajv/Vitest).
- [x] Core model: immutable applyEditOp + schema/semantic validateEditOp.
- [x] Deterministic .sci package round-trip.
- [x] Science-units: dimensions, add/subtract/multiply/divide/sqrt, parse, uncertainty basics.
- [x] Policy Gate + router skeleton (code-enforced T0-T3).
- [x] AI verifier skeleton (anchor check, units heuristic hook).
- [x] Scene graph + camera/culling.
- [x] Compute DAG skeleton (topo/dirty/evaluate).
- [x] Layout mock (contract-shaped).
- [x] Whiteboard shell component (no app wiring).
- [x] ADRs 0000-0003 + license scan script.

## In progress (parallel subagents)
- [ ] CRDT convergence baseline (LWW map, 1000-op convergence test).
- [ ] Canvas2D renderer for scene graph.
- [ ] Ink engine (capture/simplify/bounds).
- [ ] MCP/AI tool contracts.
- [ ] OOXML shadow package adapter stub.
- [ ] Minimal formula engine.
- [ ] CI workflow + local check script.
- [ ] Flow model helpers.

## Not done (major remaining work per spec)
- [ ] Real CRDT (Loro/Yjs) integration + movable tree + offline sync.
- [ ] WebGPU renderer, 50k-node perf, ink latency <=20ms real measurement.
- [ ] HarfBuzz RTL/Farsi shaping integration in editor/canvas.
- [ ] MathLive/KaTeX/OMML full integration.
- [ ] Word flow editor (ProseMirror), pagination/layout service real engine, DOCX round-trip shadow patch.
- [ ] Excel grid UI, full formula engine parity, XLSX adapter, charts/pivot fidelity.
- [ ] PPT scene/frames, PPTX adapter, presenter/animations.
- [ ] Science packs (chem/phys/bio/geo/cs/...) with verification.
- [ ] Compute DAG + Pyodide/webR/DuckDB-WASM sandboxed execution.
- [ ] AI providers real (local/cloud), constrained decoding, RAG/MCP runtime, provenance/C2PA.
- [ ] Collaboration server, auth/RBAC/audit, on-prem/air-gapped deployment.
- [ ] Full perf/security/fidelity/accessibility acceptance gates.

## Reality check
The full A0-A8 spec is a multi-phase product. This repo currently contains an executable, tested foundation and parallelized A0/A1 slices; it is not feature-complete across all four projections and all scientific/AI/enterprise levels.
