# SDD ledger — plan: docs/superpowers/plans/2026-12-19-authoring-core-a0-a1.md
Ruling: Adapt plan paths to existing PDF-Master repo structure (src/authoring-core/*, tests/*) instead of creating a new monorepo; restructuring the existing app is out of scope and risky. Cost if wrong: later migration to monorepo packages needed, but contracts and module boundaries remain compatible.
Ruling: Use TypeScript (existing stack) for core-model/science-units/ai-gateway initial implementation; Rust/WASM deferred to A0.8+ spike outcome. Cost if wrong: perf ceilings lower, but APIs/contracts stay same.
