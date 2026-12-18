# Authoring Core A0/A1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish the Authoring Core contracts and deliver a Whiteboard MVP (A0+A1) with CRDT model, .sci package, WebGPU canvas/ink baseline, Persian/RTL text, MathLive equation, and scientific units — all local-first and testable.

**Architecture:** One UDM, four projections. A0 locks contracts, core model, file format, policy/AI skeleton, and benchmarks. A1 builds the whiteboard projection on shared scene graph + renderer + ink + text/math/units. No OOXML-native editing; no AI free-text mutations.

**Tech Stack:** TypeScript (pnpm+Turborepo+Vite), Rust→WASM (core-model), Loro or Yjs (CRDT spike), WebGPU/Canvas2D fallback, HarfBuzz WASM, MathLive/KaTeX, Pyodide (later compute), Ajv (schema validation), Vitest/Playwright.

**Spec:** User-provided “Authoring Core Executive Spec” (2026-12-19) captured in task brief; contracts in `contracts/`.

## Global Constraints

- One model, four projections. UDM is the only source of truth.
- AI emits validated `EditOp[]` only; never free-text document mutation.
- Policy Gate is code-enforced; prompts cannot override data policy.
- Local-first: core features work offline or show explicit disabled reason.
- Every change is CRDT-native and undoable (single undo unit per user/AI action).
- Compute outputs carry `computedAt + envHash`; stale outputs never shown as fresh.
- RTL/Farsi day zero: HarfBuzz shaping, UAX#9 bidi, ZWNJ, Persian numerals, Jalali support.
- No GPL/AGPL embedded in distributed client without legal review; license scan in CI.
- No VBA/macro/DDE execution. No default network egress from sandboxed compute/plugins.
- Perf budgets: ink->pixel p95 <= 20ms; 50k nodes >= 55fps; keystroke->paint p95 <= 16ms.

## Review Focus

- Untrusted document/content treated as data causes prompt injection or tool misuse (expect: instruction/data separation + tool allowlist).
- Persian/RTL text breaks in selection/search/line-break/ZWNJ/mixed LTR math (expect: HarfBuzz+UAX#9 tests, visual snapshots).
- CRDT concurrent edits diverge or lose order after reload/offline merge (expect: convergence fuzz tests).
- AI returns invalid/partial EditOp and mutates document anyway (expect: schema+semantic validate, max 2 repairs, no mutation on failure).
- Scientific values accept dimensionally invalid operations (expect: unit/dimension type error, not nonsense number).

---

## Phase A0 — Contracts & Core (foundation)

### Task A0.1: Monorepo scaffold
**Files:** Create `package.json`, `pnpm-workspace.yaml`, `turbo.json`, `apps/.gitkeep`, `packages/.gitkeep`, `services/.gitkeep`, `contracts/README.md`.
**Interfaces:** Produces pnpm workspace scripts: `build`, `test`, `lint`, `typecheck`.
- [ ] **Step 1:** Create workspace config listing `apps/*`, `packages/*`, `services/*`.
- [ ] **Step 2:** Add root scripts and minimal devDependencies (typescript, turbo, vitest).
- [ ] **Step 3:** Run `pnpm install` (or `npm install` if pnpm unavailable) and `pnpm -v` check.
- [ ] **Step 4:** Run `pnpm run -r test --if-present` (or equivalent).
  **Acceptance:** Workspace installs; root scripts resolve; empty recursive test command exits 0.

### Task A0.2: Constitution and ADR skeleton
**Files:** Create/verify `docs/authoring-core/AGENTS.md`, create `docs/adr/README.md`, `docs/adr/0000-template.md`.
**Interfaces:** Produces ADR template with Status/Context/Decision/Consequences/License note.
- [ ] **Step 1:** Write ADR template and index.
- [ ] **Step 2:** Add ADR-0001 “UDM as single source of truth” stub referencing constitution.
- [ ] **Step 3:** Run markdown lint or basic `git diff --check`.
  **Acceptance:** AGENTS.md exists; ADR template contains required sections; ADR index links template and ADR-0001.

### Task A0.3: UDM schema contract
**Files:** `contracts/udm.schema.json`, `contracts/examples/udm-minimal.json`.
**Interfaces:** Produces canonical UDM schema; consumed by core-model, adapters, AI validator.
- [ ] **Step 1:** Write minimal valid example (document + one paragraph node).
- [ ] **Step 2:** Add schema validation test script `tests/contracts/udm-schema.test.ts` using Ajv.
- [ ] **Step 3:** Run `npx vitest run tests/contracts/udm-schema.test.ts`.
  **Acceptance:** Example validates against schema; missing required fields (`schemaVersion`, `rootId`) fail validation.

### Task A0.4: EditOp schema contract
**Files:** `contracts/editop.schema.json`, `contracts/examples/editop-batch.json`.
**Interfaces:** Produces `EditOp[]`/batch schema; consumed by AI gateway/verifier/applier.
- [ ] **Step 1:** Create example batch containing `replaceText` and `setFormula`.
- [ ] **Step 2:** Add Ajv tests for valid batch and invalid op (unknown op / missing node).
- [ ] **Step 3:** Run contract tests.
  **Acceptance:** Valid batch passes; invalid op rejected with schema error; `replaceText.range` enforces 2 integers.

### Task A0.5: Layout OpenAPI contract
**Files:** `contracts/layout-api.openapi.yaml`, `tests/contracts/layout-openapi.test.ts`.
**Interfaces:** Produces `/v1/layout` request/response contract for flow pagination.
- [ ] **Step 1:** Add OpenAPI lint/parse test (e.g. `@redocly/openapi-core` or `yaml`+schema check).
- [ ] **Step 2:** Validate sample request/response fixtures against component schemas.
- [ ] **Step 3:** Run test.
  **Acceptance:** OpenAPI parses; required fields (`documentId`,`udm`,`pageSetup`) enforced; response requires `layoutHash`,`pages`,`warnings`.

### Task A0.6: Core-model package skeleton (TS first, Rust-ready)
**Files:** `packages/core-model/package.json`, `packages/core-model/src/index.ts`, `packages/core-model/src/types.ts`, `packages/core-model/src/applyEditOp.ts`.
**Interfaces:** Exports `applyEditOps(doc, ops): {doc, inverseOps}`; types generated/aligned to contracts.
- [ ] **Step 1:** Write failing test for `replaceText` applying to a node.
- [ ] **Step 2:** Implement minimal pure function applier (no CRDT yet).
- [ ] **Step 3:** Run package test.
  **Acceptance:** `replaceText` updates text and returns inverse op; original doc not mutated (immutability).

### Task A0.7: EditOp validator (schema + semantic)
**Files:** `packages/core-model/src/validateEditOp.ts`, `tests/core-model/validateEditOp.test.ts`.
**Interfaces:** `validateEditOps(doc, batch): {ok, errors[]}`.
- [ ] **Step 1:** Write failing tests: unknown node, invalid range, formula missing `=`.
- [ ] **Step 2:** Implement Ajv schema validation + semantic checks (node exists, range bounds).
- [ ] **Step 3:** Run tests.
  **Acceptance:** Invalid ops return structured errors with op index/path; valid batch returns `ok:true`.

### Task A0.8: CRDT decision spike (Loro vs Yjs)
**Files:** `docs/adr/0002-crdt-selection.md`, `packages/core-model/spikes/crdt-bench.ts`.
**Interfaces:** Decision record + benchmark script.
- [ ] **Step 1:** Implement tiny convergence benchmark for both candidates (or one + documented fallback) with 1000 random ops.
- [ ] **Step 2:** Measure merge correctness, bundle size, movable-tree support notes.
- [ ] **Step 3:** Run benchmark and record numbers.
  **Acceptance:** ADR picks one with table (convergence, movable tree, memory, maturity, license); benchmark exits 0 and reports convergence=true.

### Task A0.9: .sci package format (deterministic ZIP container)
**Files:** `packages/core-model/src/sciPackage.ts`, `tests/core-model/sciPackage.test.ts`.
**Interfaces:** `packSci(manifest, parts) -> Uint8Array`, `unpackSci(bytes) -> parts`.
- [ ] **Step 1:** Write failing test: same inputs produce identical bytes/hash.
- [ ] **Step 2:** Implement deterministic packaging (sorted entries, fixed timestamps/metadata).
- [ ] **Step 3:** Run test.
  **Acceptance:** Two packs of identical input yield identical blake3/sha256 hash; unpack returns `manifest.json` and `model/` entries.

### Task A0.10: Policy Gate skeleton (code-enforced)
**Files:** `packages/ai-gateway/src/policyGate.ts`, `packages/ai-gateway/src/types.ts`, `tests/ai-gateway/policyGate.test.ts`.
**Interfaces:** `evaluatePolicy(request, docMeta, tenantPolicy): {allowed, tierMax, reasons[]}`.
- [ ] **Step 1:** Write failing tests: PHI+cloudAllowed=false blocks T3; public doc allows T3.
- [ ] **Step 2:** Implement deterministic policy evaluation (no LLM).
- [ ] **Step 3:** Run tests.
  **Acceptance:** PHI case returns `tierMax:"T2"` and denies cloud; decision includes machine-readable reason codes.

### Task A0.11: AI Gateway OpenAI-compatible skeleton
**Files:** `packages/ai-gateway/src/router.ts`, `packages/ai-gateway/src/providers/localMock.ts`, `tests/ai-gateway/router.test.ts`.
**Interfaces:** `route(request): providerCall`; local mock provider returns structured response.
- [ ] **Step 1:** Write failing test: policy-limited request routes to localMock, not cloud stub.
- [ ] **Step 2:** Implement router using PolicyGate result.
- [ ] **Step 3:** Run tests.
  **Acceptance:** Router never selects cloud provider when policy denies; returns provenance metadata (provider, tier).

### Task A0.12: Persian benchmark corpus seed
**Files:** `tests/persian-bench/README.md`, `tests/persian-bench/cases.jsonl` (20 seed cases), `tests/persian-bench/run.ts`.
**Interfaces:** Runnable benchmark harness stub with scored cases.
- [ ] **Step 1:** Add 20 seed cases (RTL paragraph, ZWNJ, mixed formula, table sort, NL->formula FA).
- [ ] **Step 2:** Implement harness that loads cases and reports pass/fail/score.
- [ ] **Step 3:** Run `pnpm test:persian-bench` (or node script).
  **Acceptance:** Harness runs offline, outputs total/score; cases include expected assertions.

### Task A0.13: License/ADR CI guard
**Files:** `.github/workflows/ci.yml` (or local CI script), `scripts/license-scan.mjs`, `docs/adr/0003-license-policy.md`.
**Interfaces:** CI job fails on banned licenses in distributed packages.
- [ ] **Step 1:** Add script scanning dependency licenses for AGPL/GPL/unknown.
- [ ] **Step 2:** Wire into CI/test command.
- [ ] **Step 3:** Run scan locally.
  **Acceptance:** Scan exits non-zero on banned license fixture; exits 0 on clean fixture; ADR documents allow/deny/review list.

---

## Phase A1 — Whiteboard MVP (scientific canvas)

### Task A1.1: Web canvas app shell
**Files:** `apps/web/package.json`, `apps/web/index.html`, `apps/web/src/main.tsx`, `apps/web/src/App.tsx`.
**Interfaces:** Renders canvas viewport with pan/zoom state.
- [ ] **Step 1:** Scaffold React+Vite app in workspace.
- [ ] **Step 2:** Render full-screen canvas and HUD (zoom %, fps).
- [ ] **Step 3:** Run `pnpm --filter web dev/build`.
  **Acceptance:** App builds; canvas fills viewport; zoom state visible.

### Task A1.2: Scene graph core
**Files:** `packages/scene-graph/src/types.ts`, `packages/scene-graph/src/index.ts`, `tests/scene-graph/sceneGraph.test.ts`.
**Interfaces:** `createNode`, `insertNode`, `moveNode`, `hitTest` for rect/point.
- [ ] **Step 1:** Write failing tests for insert/move/hitTest.
- [ ] **Step 2:** Implement minimal immutable scene graph.
- [ ] **Step 3:** Run tests.
  **Acceptance:** Move updates node transform; hitTest returns topmost node; no mutation of prior state.

### Task A1.3: WebGPU renderer spike + Canvas2D fallback
**Files:** `packages/renderer-webgpu/src/renderer.ts`, `packages/renderer-webgpu/src/canvas2dFallback.ts`, `docs/adr/0004-renderer-selection.md`.
**Interfaces:** `renderFrame(scene, camera): {ms, backend}`.
- [ ] **Step 1:** Implement backend detection (WebGPU else Canvas2D).
- [ ] **Step 2:** Render 10k rectangles benchmark.
- [ ] **Step 3:** Record fps/ms.
  **Acceptance:** Benchmark runs on both paths where available; ADR records numbers and chosen default.

### Task A1.4: Pan/zoom camera + culling
**Files:** `packages/scene-graph/src/camera.ts`, `packages/renderer-webgpu/src/cull.ts`, `tests/scene-graph/camera.test.ts`.
**Interfaces:** `worldToScreen`, `screenToWorld`, `visibleBounds`.
- [ ] **Step 1:** Write tests for zoom-at-point invariance.
- [ ] **Step 2:** Implement camera math and viewport culling.
- [ ] **Step 3:** Run tests.
  **Acceptance:** Zooming at cursor keeps world point stable within 0.01px; culling excludes offscreen nodes.

### Task A1.5: Ink capture (wet ink)
**Files:** `apps/web/src/ink/InkLayer.tsx`, `apps/web/src/ink/pointer.ts`, `tests/web/inkLatency.test.ts` (or bench script).
**Interfaces:** Captures pointer events, coalesced/predicted points, renders wet stroke.
- [ ] **Step 1:** Implement pointerdown/move/up with `getCoalescedEvents()`/`getPredictedEvents()`.
- [ ] **Step 2:** Render wet stroke directly (no React state per point).
- [ ] **Step 3:** Add latency measurement overlay.
  **Acceptance:** Drawing produces continuous stroke; overlay reports per-frame input-to-draw latency metric; no console errors on pointer cancel.

### Task A1.6: Dry ink stroke model + simplification
**Files:** `packages/scene-graph/src/ink.ts`, `tests/scene-graph/ink.test.ts`.
**Interfaces:** `finalizeStroke(points): InkStrokeNode` with fitted points.
- [ ] **Step 1:** Write failing test: simplification reduces points but preserves endpoints.
- [ ] **Step 2:** Implement RDP simplification and stroke node creation.
- [ ] **Step 3:** Run tests.
  **Acceptance:** Final stroke keeps first/last point; point count reduced for noisy line; node has stable id and bounds.

### Task A1.7: Shape tools (rect/ellipse/arrow)
**Files:** `packages/scene-graph/src/shapes.ts`, `apps/web/src/tools/ShapeTool.ts`.
**Interfaces:** Shape node creation/edit handles.
- [ ] **Step 1:** Add scene-graph tests for shape bounds.
- [ ] **Step 2:** Implement rect/ellipse/arrow creation via drag.
- [ ] **Step 3:** Manual/automated UI smoke test.
  **Acceptance:** Three shapes can be created, selected, moved; bounds match geometry.

### Task A1.8: Persian/RTL text on canvas
**Files:** `packages/renderer-webgpu/src/text/shaper.ts`, `tests/renderer/text-rtl.test.ts`, `tests/visual/persian-text.spec.ts`.
**Interfaces:** `shapeText(text, locale, direction): glyphRuns`.
- [ ] **Step 1:** Integrate HarfBuzz WASM shaping wrapper (or existing package) with fallback.
- [ ] **Step 2:** Add tests for ZWNJ and mixed Arabic/Latin digits.
- [ ] **Step 3:** Add Playwright visual snapshot for a Persian sentence.
  **Acceptance:** Persian sample renders with correct joining (visual snapshot baseline); ZWNJ case does not collapse; mixed LTR number inside RTL line renders in correct order.

### Task A1.9: MathLive equation node
**Files:** `apps/web/src/components/EquationEditor.tsx`, `packages/scene-graph/src/equation.ts`, `tests/scene-graph/equation.test.ts`.
**Interfaces:** Equation node stores `latex`, `mathml?`, bounds.
- [ ] **Step 1:** Write failing test for equation node serialization.
- [ ] **Step 2:** Add MathLive editor overlay creating/updating equation nodes.
- [ ] **Step 3:** Run tests/build.
  **Acceptance:** User can insert equation, edit LaTeX, and see node persisted in scene state; invalid empty equation is not committed.

### Task A1.10: Science-units core (dimensions/sig figs)
**Files:** `packages/science-units/src/index.ts`, `packages/science-units/src/dimensions.ts`, `tests/science-units/units.test.ts`.
**Interfaces:** `parseQuantity`, `add`, `multiply`, `formatSigFigs`.
- [ ] **Step 1:** Write failing tests: `5 m + 3 s` throws dimensional error; `2.0*3.00` sig figs handled.
- [ ] **Step 2:** Implement minimal dimension vector and quantity ops.
- [ ] **Step 3:** Run tests.
  **Acceptance:** Dimensional mismatch returns typed error code; compatible operations compute correct value/unit.

### Task A1.11: Whiteboard units overlay (user-facing validation)
**Files:** `apps/web/src/tools/UnitsPanel.tsx`, `tests/web/unitsPanel.test.tsx`.
**Interfaces:** UI calls `science-units` and shows result/error.
- [ ] **Step 1:** Add panel with two quantity inputs and operation selector.
- [ ] **Step 2:** Show localized Persian error for dimension mismatch.
- [ ] **Step 3:** Run UI test.
  **Acceptance:** `5 m + 3 s` displays dimension error; `5 m + 3 m` displays `8 m`.

### Task A1.12: A1 performance harness
**Files:** `tests/perf/canvas-bench.ts`, `docs/authoring-core/perf-baseline.md`.
**Interfaces:** Bench script reports fps and input latency proxy.
- [ ] **Step 1:** Script generates 10k/50k nodes and measures frame times.
- [ ] **Step 2:** Measure ink draw loop latency proxy during pointer move.
- [ ] **Step 3:** Save baseline doc.
  **Acceptance:** Bench outputs p50/p95 frame ms and fps for 10k/50k; baseline file records machine/date/ numbers.

### Task A1.13: A1 acceptance demo + exit gate checklist
**Files:** `docs/authoring-core/a1-exit-checklist.md`, `tests/e2e/whiteboard-mvp.spec.ts`.
**Interfaces:** End-to-end smoke for whiteboard MVP.
- [ ] **Step 1:** E2E: open app, pan/zoom, draw ink, add shape, add Persian text, add equation, run units check.
- [ ] **Step 2:** Record pass/fail in checklist with evidence links/screenshots.
- [ ] **Step 3:** Run e2e.
  **Acceptance:** All A1 MVP actions complete in one session; checklist shows ink latency metric captured and 50k-node bench recorded.

---

## Dependencies (DAG)

- A0.1 -> A0.2..A0.13
- A0.3,A0.4 -> A0.6,A0.7
- A0.6,A0.7 -> A0.9
- A0.8 -> core-model CRDT integration (post-A1)
- A0.10 -> A0.11
- A1.1 -> A1.4,A1.5,A1.7,A1.9,A1.11
- A1.2 -> A1.3,A1.4,A1.6,A1.7,A1.9
- A1.3,A1.4 -> A1.12
- A1.8 -> A1.13
- A1.10 -> A1.11 -> A1.13

## Out of Scope (A0/A1)

- Full DOCX/XLSX/PPTX round-trip adapters (A2-A4).
- Full formula engine parity (A3).
- Real local LLM inference/runtime packaging (beyond mock/provider interface).
- Multi-user collab server (A7).
- Science packs beyond units/math overlay (A5).

## Execution Handoff

Plan complete and saved to `docs/superpowers/plans/2026-12-19-authoring-core-a0-a1.md`. Two execution options:

1. **Subagent-Driven (this session)** — fresh subagent per task + review between tasks; best for quality/parallel-safe checkpoints.
2. **Parallel Session (separate)** — execute plan task-by-task in a clean session with checkpoints.

Recommended: **Subagent-Driven** for A0 (contracts/core) because errors here propagate to every later phase; then Parallel Session is fine for isolated A1 UI tasks after A0.6/A1.2 stabilize.
