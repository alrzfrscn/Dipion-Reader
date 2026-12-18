# ADR-0003: License Policy for Distributed Client

- **Status:** Accepted
- **Date:** 2026-12-19
- **Owners:** Authoring Core
- **Related:** `AGENTS.md` dependency/license rules; A0.13

## Context

The Authoring Core will ship a distributed client (web/desktop/Tauri) and may embed Rust/WASM/JS dependencies. Copyleft obligations (GPL/AGPL/SSPL) can create incompatible distribution requirements for a commercial/offline-capable client. The constitution requires no GPL/AGPL embedded in distributed client without legal review and a CI license scan.

## Decision

Adopt a conservative license policy enforced by automated scan and review.

- **Banned in distributed client without legal review:** AGPL, GPL, LGPL (GPL-family, conservative), SSPL.
- **Unknown/missing license:** treated as banned (`UNKNOWN` placeholder) until reviewed.
- **Allowed (typical, still recorded):** MIT, Apache-2.0, BSD-2/3-Clause, ISC, CC0, Unlicense (confirm per package).
- Every new dependency records name, version, license, and distribution impact in PR/ADR when consequential.
- CI/local gate: `node scripts/license-scan.mjs` scans `package.json` deps/devDeps and fails (exit 1) on banned/unknown licenses.
- For Rust/WASM crates and non-npm assets, use equivalent cargo/license scanning before embedding (follow-up tooling).

## Consequences

### Positive
- Prevents accidental copyleft embedding in shipped client.
- Makes license status visible and testable.

### Negative / Tradeoffs
- Some useful libraries may be blocked pending legal review or replacement.
- Metadata-only scan can miss transitive or non-npm licenses; it is a gate, not legal advice.

### Follow-up
- Extend scanner to cover transitive deps and cargo crates.
- Add CI job running license scan on dependency changes.
- Maintain a legal-review allowlist only with explicit approval record.

## License notes

- New dependencies introduced: none by this ADR; adds `scripts/license-scan.mjs` (internal).
- GPL/AGPL/SSPL in distributed client: banned without legal review.
- Compliance action: run `node scripts/license-scan.mjs`; block merge/release on exit 1.
