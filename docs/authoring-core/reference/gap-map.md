# Gap Map (Stage 1)

Baseline: authoring-core tests 50 files / 273 tests passing (2026-12-19).

## Current modules vs reference-project signals

### Word / Flow (`flow/`, `core-model/`, `adapters-ooxml/docxPatch.ts`)
- Have: basic flow model/editor, docx patch/shadow package, markdown export, comments/provenance hooks.
- References: WordCraft (command-driven editor, styles/review/OOXML fidelity), Everything/Documents (JS UI patterns).
- Gaps: real rich-text editing model, styles, tracked changes, pagination/layout engine, DOCX import/export fidelity, RTL shaping.
- Portable now (MIT/Apache): command registry shape, doc model operations, import/export test fixtures strategy.

### Sheet (`sheet/`, `formula/`, `compute-dag/`)
- Have: sheet model/grid UI, csv, recalc, formula engine (small), xlsx patch.
- References: Lattice/GridCraft (500+ functions, dynamic arrays, XLSX fidelity, pivot/charts), Everything/Spreadsheet.
- Gaps: formula coverage/parity, dependency graph integration, selection/fill/clipboard, charts/pivot, XLSX round-trip.
- Portable now: add common formula functions/tests (SUM/AVERAGE/MIN/MAX/IF/COUNT/COUNTA/ROUND/ABS) and parser improvements; add command IDs.

### Slides (`slides/`, `scene-graph/`, `adapters-ooxml/pptxPatch.ts`)
- Have: slide model/editor/outline, pptx patch.
- References: DeckCraft/Everything Presentation.
- Gaps: frame constraints, master/layouts, animations/presenter, PPTX fidelity, text/shape editing.
- Portable now: slide command model, scene/frame constraints.

### Whiteboard (`whiteboard/`, `ink/`, `renderer/`, `scene-graph/`)
- Have: store/commands, interactive canvas, ink engine, canvas renderer, camera.
- References: Excalidraw (MIT, interaction model), tldraw (reference-only UX), drafft-ink (reference-only perf).
- Gaps: tool palette completeness, selection/resize/rotate, text/sticky, connectors, export, collaboration cursors, perf measurements.
- Portable now (MIT): keyboard shortcut map, tool/command naming, shape/text tool primitives, export-to-JSON/SVG patterns (clean-room).

### AI/Verification/Security (`ai-gateway/`, `ai-verifier/`, `sandbox/`)
- Have: policy gate, provider registry, constrained edit ops, MCP runtime stub, verifier/sandbox basics.
- References: AGENTS.md capability ladder; WordCraft/Lattice agent/MCP command surfaces.
- Gaps: real provider adapters, schema-constrained decoding, provenance UI, RAG indexing real, sandbox hardening.
- Portable now: command catalog/MCP tool naming alignment.

## Prioritized backlog (executable)

1. **Reference integration infra (done)**: license-gated registry.
2. **Whiteboard command/shortcut layer** (MIT-inspired): add command IDs + keyboard shortcuts + tests.
3. **Formula engine expansion** (Lattice-inspired): add common functions + tests.
4. **Sheet command surface**: align operations to command IDs for AI/EditOp.
5. **OOXML fidelity tests**: golden round-trip fixtures per format.
6. **Whiteboard export/import**: JSON snapshot + SVG export (clean-room).
7. **Provenance/verification wiring**: ensure AI-produced ops carry verification status.
8. **Perf/RTL measurement harness**.

## Stage 2 selected (now)
Implement 2+3 as small, testable slices:
- Add `whiteboard/commandRegistry.ts` (command IDs + default shortcuts) and tests.
- Extend formula engine with `COUNT`, `COUNTA`, `ROUND`, `ABS`, `MIN`, `MAX` (already some?) / ensure behavior; add tests.
- Run targeted tests after each slice, then full authoring-core suite.
