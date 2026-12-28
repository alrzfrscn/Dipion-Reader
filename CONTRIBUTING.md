# Contributing to Dipion Reader

Thank you for your interest in contributing to Dipion Reader.

## Development Setup

- **Node.js 20+** (CI uses Node 22)
- **Rust 1.88+** (only required for native Tauri desktop builds)

```bash
npm install
npm run dev        # Start Vite dev server at http://localhost:5173
npm run typecheck  # Run TypeScript type-checking (tsc -b)
npm test           # Run Vitest unit test suite
npm run build      # Type-check + build production bundle in dist/
```

For Tauri desktop changes (on Linux, install `libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf` first):

```bash
npm run tauri dev
cd src-tauri && cargo test
```

## Making Changes

1. Fork the repository and create a focused branch from `main`.
2. Keep pull requests small and scoped to one fix or feature.
3. Add or update unit tests for behavioral changes (TypeScript in `src/**/*.test.*` or Rust in `src-tauri/src/`).
4. Follow the design tokens and rules in [`.impeccable.md`](./.impeccable.md) for UI changes.
5. Run `npm run typecheck`, `npm test`, and `npm run build` before opening your PR.

## Reporting Bugs & Suggesting Features

Use the GitHub Issue templates in `.github/ISSUE_TEMPLATE/` and include your OS, app version (or browser), and reproduction steps.

## License

By contributing, you agree that your contributions will be licensed under the [MIT License](./LICENSE).
