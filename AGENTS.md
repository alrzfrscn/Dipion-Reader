# AGENTS.md — Authoring Core Constitution

> This file is the non-negotiable operating contract for any human or agent working on the Authoring Core.
> If a task conflicts with this file, stop and escalate with an ADR proposal. Do not silently violate it.

## Mission

Build a single **Authoring Core** that powers four projections over one model:

- **Word / Flow document** (paged, styled, tracked changes, comments)
- **Excel / Sheet** (grid + formulas + analytics)
- **PowerPoint / Slides** (framed scene)
- **Scientific Whiteboard** (infinite canvas, ink, STEM objects)

All sciences must be workable on the same core. AI is internal to the product and must support:
- cloud frontier models at full capability when policy allows, and
- local/offline models with graceful, explicit degradation when policy requires.

This is a companion to the PDF-core spec; PDF/UA/signing/provenance decisions must remain compatible.

## The 10 Non‑Negotiable Decisions

| # | Decision | Rule |
|---|---|---|
| 1 | **One model, four projections** | Word/Excel/PPT/Whiteboard are projections over one UDM, not four separate editors. No feature may create a second source of truth. |
| 2 | **Slide = constrained frame on the infinite canvas** | Whiteboard and Slides share one Scene Graph. Whiteboard→Deck is a model operation, not export. |
| 3 | **Adapter pattern for foreign formats** | OOXML is never the native model. Use Shadow Package + surgical patching. Preserve unknown parts byte-for-byte. |
| 4 | **AI never writes free text directly into the document** | AI emits validated `EditOp[]` only. No raw LLM text is pasted into the model. |
| 5 | **Every scientific AI output must be machine-verifiable** | Verify with CAS / units / sandbox execution / recalculation as applicable. Unverified output is labeled `unverified`, never shown as fact. |
| 6 | **Privacy routing is a Policy Engine, not a prompt instruction** | Data classification and tier routing are enforced in code. Prompts cannot override policy. |
| 7 | **Local-first** | Every core capability works offline or is explicitly disabled with reason. No blank-screen/offline-dead features. |
| 8 | **Everything is CRDT-native and undoable** | Every human or AI change is a CRDT transaction and a single undo unit. History/provenance is mandatory. |
| 9 | **Computation is a first-class document citizen** | Reactive DAG connects cell/code/equation across all four surfaces. No stale output without `computedAt + envHash`. |
| 10 | **RTL/Farsi from day zero** | HarfBuzz shaping, UAX#9 bidi, ZWNJ, Persian/Arabic numerals, Jalali calendar are core requirements, not post-hoc i18n. |

## Architecture Boundaries

### Layered model (UDM)
- **L1 Flow Tree**: paragraphs, runs, tables, styles, sections.
- **L2 Scene Graph**: canvas, frames/slides, shapes, ink, charts, media.
- **L3 Compute Graph**: reactive DAG for code/cell/equation/data bindings.
- **L4 Provenance**: actor (human/AI), source, reason, verification, C2PA/signature links.

Adapters map UDM to/from DOCX/XLSX/PPTX/PDF/ODF/LaTeX/MD/Notebook. Adapters are lossy-aware, never authoritative.

### Source of truth rules
- Native state = UDM + CRDT update log.
- Foreign file bytes = shadow source for round-trip fidelity, not editable truth.
- On save: patch understood nodes surgically; preserve `understood:false` nodes unchanged.
- Every node has stable ULID id, fractional index, typed attrs, optional semantic payload, optional provenance.

### Compute rules
- DAG is extracted statically from AST/references (no hidden state).
- Evaluation is deterministic given `envHash + seed + dataset hashes`.
- Outputs carry `computedAt`, `envHash`, `inputsHash`; stale outputs are marked stale, never silently reused.
- Reproducibility manifest is part of the document package.

## AI Rules

### Capability ladder
- **T0 Deterministic/symbolic (no LLM)**: SymPy, pint, DuckDB, ngspice, RDKit, validators. Always available offline.
- **T1 Small local (0.5–4B) / specialized non-LLM**: autocomplete, embeddings, OCR, ink/shape/layout detection. Offline.
- **T2 Medium local (7–32B)**: rewrite/reason/formula generation on capable hardware. Offline/on-prem.
- **T3 Cloud frontier**: deep reasoning, long context, vision, agentic. Network + policy required.

Every AI feature declares a `CapabilityContract`: `minTier`, `preferredTier`, `cloudAllowed`, `degradedBehavior`.

### AI Gateway (mandatory pipeline)
`PolicyGate -> Classifier -> Router -> Cache -> Executor -> Validator -> Provenance`

- Internal API is OpenAI-compatible (`/v1/chat/completions`, `/v1/embeddings`).
- TS orchestration: Vercel AI SDK. Python proxy/orchestration: LiteLLM/LangGraph as appropriate.
- Observability: OpenTelemetry GenAI semconv + Langfuse. Eval in CI: promptfoo/DeepEval/Inspect.

### EditOp-only mutation
- AI output schema: `EditOp[]` (JSON Schema / tool schema / constrained decoding).
- Pipeline: `generate -> schema validate -> semantic validate -> dry-run diff -> (user confirm if destructive) -> apply as single CRDT tx -> provenance record`.
- Invalid output: reject, repair up to 2 attempts, else fail transparently with no document mutation.

### Verification (trust-but-verify)
- Math claim: SymPy simplify/eval + numeric sample.
- Physics/units: pint dimensional analysis.
- Excel formula: recalc + expected/boundary checks.
- Code: sandbox execute + assertions.
- Chemistry: RDKit sanitize/valence/balance.
- Document-grounded claim: must cite `nodeId + page/anchor + rect`; uncited claim is rejected.
- Stats: recompute from source data.

### Security (top threat: indirect prompt injection)
- Document/content is DATA, never instructions. Separate instruction/data channels.
- Tool allowlist per task; network/file tools disabled for document-processing tasks by default.
- Human confirmation for destructive/exfiltrating actions (delete/send/share/sign/pay).
- CDR/sandbox for untrusted inputs. No VBA/macro/DDE execution.
- PII/PHI classification forces T0–T2 and blocks T3 in code.

## Format & Fidelity Rules

- Shadow Package for OOXML: original package stored; patch only understood parts.
- Fidelity budget is a release metric (e.g. 98% corpus round-trip with no meaningful visual delta). No release without corpus report.
- Formula correctness budget: >= 99.5% differential match vs reference engine on corpus.
- Differential testing harness compares against LibreOffice headless (and nightly Excel runner where available).

## Performance Budgets (acceptance)

- Keystroke -> paint (Word/Sheet): p95 <= 16ms.
- Ink -> pixel: p95 <= 20ms.
- Open 10MB DOCX: <= 2s to first page.
- Recalc 100k cells: <= 150ms.
- 50k-node canvas: >= 55fps.
- Local AI first token: <= 400ms (target hardware declared per bench).
- Cloud AI first token: <= 1.2s.
- Large-doc tab memory: <= 600MB.
- Desktop binary (no model): <= 120MB.

## RTL/Farsi Requirements

- HarfBuzz WASM shaping; UAX#9 bidi; correct ZWNJ behavior in line-break/search/selection/sort.
- Mixed LTR equation inside RTL paragraph is correct.
- Persian/Arabic/Latin numeral modes.
- Jalali/Hijri/Gregorian calendar support in fields/cells/headers.
- Font fallback chain (Vazirmatn/Estedad/Noto Naskh Arabic; licensed fonts only with explicit license check).
- Visual regression tests for Persian typography are mandatory.

## Repo Layout (target)

```text
contracts/                 # schemas/OpenAPI/MCP tool contracts (write first)
apps/                      # web / desktop (Tauri) / server
packages/
  core-model/              # Rust->WASM UDM + CRDT
  scene-graph/
  renderer-webgpu/
  flow-editor/
  sheet-grid/
  formula-adapter/
  compute-dag/
  science-units/
  ai-gateway/
  ai-verifier/
  adapters-ooxml/
  science-packs/*
services/                  # layout / convert / sandbox / collab
tests/                     # corpus / differential / visual-regression / persian-bench
docs/adr/
```

## Dependency DAG (must follow)

`contracts -> core-model -> scene-graph -> renderer`
`core-model -> compute-dag -> science-units`
`scene-graph -> flow-editor/sheet-grid -> adapters-ooxml`
`ai-gateway -> ai-verifier -> science-packs`
`collab -> desktop -> enterprise`

## Agent Working Rules

- Every task is 15–30 minutes, with explicit input, output, dependency, and numeric/observable acceptance criteria.
- No task is “done” without a test or measurable check.
- Contracts before implementation. ADR for every consequential decision.
- Do not hardcode fast-moving versions; verify versions/licenses in a Spike ADR before locking.
- No GPL/AGPL dependency embedded into distributed client without legal review; CI license scan required.
- Prefer small focused files; do not restructure unrelated code.
- Never add VBA/macro execution, hidden network egress, or prompt-overridable policy bypass.
- For any scientific/AI feature, add verification and provenance in the same task/PR.

## Definition of Done (global)

- Tests pass (unit + relevant differential/visual/convergence).
- Schema/contract updated when behavior changes.
- Provenance/audit recorded for AI or compute-producing changes.
- Offline behavior declared (`works` / `degraded with reason` / `blocked by policy`).
- RTL impact considered; Persian visual test added when text/layout/rendering changes.
- License scan clean for new dependencies.
- ADR added/updated for architectural decisions.
