# Authoring Core — Agent Handoff Package

This folder contains the ready-to-handover package for the Authoring Core (Word/Excel/PPT/Scientific Whiteboard + layered AI).

## Contents

- `AGENTS.md` / `CONSTITUTION.md` — non-negotiable operating contract (also applied to repo root `AGENTS.md`).
- `../../contracts/udm.schema.json` — canonical UDM schema.
- `../../contracts/editop.schema.json` — AI/tool EditOp schema.
- `../../contracts/layout-api.openapi.yaml` — Layout-as-a-Service OpenAPI.
- `../../contracts/examples/` — minimal valid fixtures.
- `../../tests/contracts/contracts.test.ts` — schema validation tests (Ajv, Vitest).
- `../superpowers/plans/2026-12-19-authoring-core-a0-a1.md` — A0/A1 execution backlog (15–30 min tasks).

## Quick check

```bash
npm run test:contracts
```

## Apply status

Applied to this repo:
- Root `AGENTS.md` created (agent constitution active).
- `contracts/` added with UDM/EditOp/Layout contracts + examples.
- `tests/contracts/` added and passing.
- `package.json` has `test:contracts` script and `ajv` dev dependency.

Next execution step: start with A0.1/A0.2 from the A0/A1 plan (monorepo/ADR formalization) or continue with A0.6+ implementation slices on top of these contracts.
