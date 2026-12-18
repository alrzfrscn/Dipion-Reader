# Contracts

This folder contains the canonical contracts for the Authoring Core.

- `udm.schema.json` — Unified Document Model (UDM) schema (single source of truth).
- `editop.schema.json` — AI/tool structured mutation schema (`EditOp` / `editOpBatch`).
- `layout-api.openapi.yaml` — Layout-as-a-Service OpenAPI contract.
- `examples/` — minimal valid fixtures used by contract tests.

Rules:
- Contracts are written before implementation.
- Any behavior change that affects model/ops/layout must update contracts and tests.
- AI mutations must validate against `editop.schema.json` before apply.
- Unknown/foreign OOXML parts are preserved via shadow metadata (`foreign.understood=false`).
