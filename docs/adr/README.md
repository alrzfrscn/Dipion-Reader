# Architecture Decision Records (ADRs)

This directory records consequential decisions for the Authoring Core.

## Rules

- Every consequential architectural, security, licensing, or format decision gets an ADR.
- ADRs are short, factual, and grounded in `AGENTS.md` / the Authoring Core spec.
- Status values: `Proposed`, `Accepted`, `Superseded`, `Rejected`.
- New code must not silently violate an accepted ADR. If a task conflicts, propose a new ADR.

## Index

| ADR | Title | Status |
|---|---|---|
| [0000](./0000-template.md) | Template | Accepted |
| [0001](./0001-udm-single-source-of-truth.md) | UDM as Single Source of Truth | Accepted |
| [0002](./0002-crdt-selection-spike.md) | CRDT Selection Spike (Loro vs Yjs) | Proposed |
| [0003](./0003-license-policy.md) | License Policy for Distributed Client | Accepted |
