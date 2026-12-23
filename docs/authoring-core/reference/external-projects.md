# External Reference Projects (for Authoring Core)

This registry records external projects the user asked to "use in the project" (2026-12-19).
Purpose: study/reference for architecture and feature ideas, and selective porting of **license-compatible** patterns into `src/authoring-core/*`.

## License gate (must pass before copying code)

| Project | Repo | License | Use in this repo |
|---|---|---|---|
| WordCraft | https://github.com/storytold/wordcraft | Apache-2.0 | OK to study; port/adapt small patterns with attribution. No Rust runtime dependency required. |
| Lattice / GridCraft | https://github.com/shaansundar/lattice | Apache-2.0 | OK to study; formula/grid/OOXML ideas portable. |
| DeckCraft (ArtCraft) | https://github.com/storytold/artcraft (apps) | Apache-2.0 (repo license) | OK to study; verify per-file license before copying. |
| Everything (Puter) | https://github.com/HeyPuter/everything | MIT | OK to study/adapt with attribution; closest JS stack match. |
| Excalidraw | https://github.com/excalidraw/excalidraw | MIT | OK to study/adapt patterns with attribution. |
| tldraw | https://github.com/tldraw/tldraw | tldraw license (custom; prod restricted) | **Reference only. Do not copy code/assets.** No production embedding without commercial license. |
| drafft-ink | https://github.com/PatWie/drafft-ink | AGPL-3.0 | **Reference only. Do not embed/copy into distributed client.** (AGENTS.md license policy) |

AGENTS.md rule: no GPL/AGPL dependency embedded into distributed client without legal review.

## What to borrow (mapped to our modules)

| External project | Borrowed idea | Our target |
|---|---|---|
| WordCraft | DOCX round-trip mindset, clean-room editor structure, command model | `adapters-ooxml/`, `flow/`, `core-model/` |
| Lattice/GridCraft | formula engine coverage, grid perf patterns, XLSX fidelity tests | `formula/`, `sheet/`, `adapters-ooxml/xlsxPatch.ts` |
| DeckCraft | PPTX slide/frame model, scene constraints | `slides/`, `scene-graph/`, `adapters-ooxml/pptxPatch.ts` |
| Everything | unified app shell patterns for docs/sheets/slides/whiteboard, JS UI patterns | `src/authoring-core/*` UI shells, app wiring |
| Excalidraw | whiteboard interaction ergonomics, command/shortcut patterns, shape tools | `whiteboard/` |
| tldraw | infinite-canvas UX patterns (reference only) | `whiteboard/`, `scene-graph/` |
| drafft-ink | ink/perf/WebGPU ideas (reference only) | `ink/`, `renderer/` |

## Integration strategy (safe default)

1. **Reference registry** (this file) + license gate — no code vendored.
2. **Gap map**: compare each external project capability to current `src/authoring-core` status and pick portable wins.
3. **Port compatible patterns** only from MIT/Apache projects, with attribution in file header/comment and tests.
4. **Never copy** AGPL/tldraw code into shipped source. If a pattern is needed, reimplement clean-room from spec/behavior.
5. **Verify after each stage**: run targeted tests, then full `tests/authoring-core`.

## Stage log

- Stage 0 (2026-12-19): Registry created. Licenses checked via GitHub API. Baseline tests: 50 files / 273 tests passing (`tests/authoring-core`), contracts 5/5 passing.
- Stage 1 (2026-12-19): Gap map created (`gap-map.md`) mapping external reference patterns to our modules; selected safe portable slices.
- Stage 2 (2026-12-19): Formula engine extended (Lattice-inspired, clean-room) with `ABS`, `ROUND`, `COUNT`, `COUNTA` + tests (`tests/authoring-core/formulaEngine.test.ts` now 8 tests). Added whiteboard command surface (`src/authoring-core/whiteboard/commandSurface.ts`) + tests. Verification: targeted tests passed; full `tests/authoring-core` passed (51 files / 279 tests).
- Stage 3 (2026-12-19): Formula engine extended further with string literal support and `LEN`, `TRIM`, `CONCAT/CONCATENATE`, `SUMIF` (clean-room). Whiteboard command dispatch wired (`dispatchWhiteboardCommand`). Verification: formula tests 10 pass; whiteboard command surface tests 4 pass; contracts 5/5 pass; full `tests/authoring-core` **51 files / 282 tests pass**.
- Stage 4 (2026-12-19): Formula engine extended with `LEFT`, `RIGHT`, `MID`, `IFERROR` (clean-room). WhiteboardShell wired to command-surface keyboard shortcuts (safe subset). Added OOXML shadow-package round-trip safety tests (`ooxml-roundtrip-reference.test.ts`). Verification: formula tests 12 pass; whiteboard shell shortcut tests 1 pass (+ existing shell tests 5 pass); OOXML round-trip tests 3 pass; full `tests/authoring-core` **53 files / 288 tests pass**.
- Stage 5 (2026-12-19): Formula engine extended with `PRODUCT`, `AND`, `OR`, `NOT`, `LOWER`, `UPPER` (clean-room). Whiteboard tool/command IDs unified further (`equation` added to store + command surface). Verification: formula tests 13 pass; whiteboard command/store/commands tests 15 pass; full `tests/authoring-core` **53 files / 289 tests pass**.
