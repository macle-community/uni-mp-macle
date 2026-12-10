# Agent Guide

## Project layout

- `src/` — TypeScript Vite plugin, compatibility reporter, rules, and WXML/WXSS/JavaScript transformers (24 files, ~7.7k LOC).
- `scripts/` — build helpers; `extract-rules.ts` regenerates `src/core/rules/rules.ts` from the legacy root `index.js`.
- `vscode/` — VS Code extension (54 TS files) with its own TypeScript build. There is **no** `hbuilderx-plugin/` folder; references to it are stale.
- `lib/`, `scripts/lib/`, `vscode/lib/` — generated build output. Edit TypeScript sources instead; do not hand-edit generated output.
- `bin/uni-macle.js` — published CLI wrapper; `bin/uni-macle-h5.js` is the second published binary.
- `docs/` — `ARCHITECTURE.md` (how pieces fit), `CODE_REVIEW.md` (known defects), `STANDARDS.md` (mandatory human + AI coding standards).

## Development

- Install dependencies with `npm install`.
  - Note: root `prepare` runs `npm run build`, which compiles `vscode/` too. `vscode/` dependencies must be present (`cd vscode && npm install`) or root install/build fails. This is a known P0 (see `docs/CODE_REVIEW.md` P0-3).
- Run `npm run build` to type-check and compile the plugin, rules generator, and VS Code extension.
- Run `npm run extract-rules` only when intentionally refreshing compatibility rules from root `index.js`; it overwrites `src/core/rules/rules.ts`. Never hand-edit `rules.ts`.
  - Macle-only rules with no WeChat documentation page belong in `src/core/rules/rule-supplements.ts` (`SUPPLEMENTAL_APIS`), not in `rules.ts`. The generated file imports and merges them, and re-applies `RULE_STATUS_OVERRIDES`, so regeneration is lossless and idempotent.
  - The extractor is now fail-loud: it exits non-zero if the sandbox evaluation throws, if a declaration with a documentation URL does not survive evaluation, if a WeChat-documented value matches no rule category, or if zero rules are produced. Guaranteed-skipped WXML structural entries are reported as `[Info]`.
- `npm pack --dry-run` checks the main package contents. For the VS Code extension, run `npm pack --dry-run ./vscode` (the `hbuilderx-plugin` path in older docs does not exist).

## Testing

- `npm test` runs unit + integration + e2e suites (35 cases). **A test script exists** — older AGENTS.md text claiming otherwise was incorrect.
- Tests load compiled `lib/` output; `npm test` assumes a successful build has run.
- Do not add shell-glob-expanded test invocations (`tests/*.test.cjs` breaks on Windows); use `node --test tests/` or an explicit file list.
- Any new transformer or adapter needs direct unit tests (see `docs/STANDARDS.md` §7).

## Quality gates

- `npm run typecheck` — `tsc` for `src/`, `scripts/`, and `vscode/`
- `npm run lint` — `eslint . --max-warnings=0` (ignores `lib/`, `dist/`, `scripts/lib/`, `bin/`, `skill/`, `index.js`)
- `npm test` — all three suites must pass

All three run on every PR via `.github/workflows/ci.yml` (single `ubuntu-latest` Node 22 job today; Windows CI is a tracked gap — see `docs/CODE_REVIEW.md` P1-5).

## Change guidance

- Keep transformer changes focused and preserve the existing conversion/report behavior unless the task calls for a behavior change.
- When changing package entry points or generated files, verify the corresponding build and package configuration too (`package.json` `files`/`main`/`bin`, `vscode/package.json` `main`/`files`, then `npm pack --dry-run`).
- Do not manually edit generated output under `lib/`, `scripts/lib/`, `vscode/lib/`.
- `core/` (under `src/`) must never import `vscode/` or `bin/`. Editor/CI concerns live in `vscode/`; the boundary is compiled `lib/` output.
- For behavior changes, add or run focused checks for the affected transformation or plugin hook, then run the full gates above.

## Docs to read first

- `docs/ARCHITECTURE.md` — layering, data flow, module map, concurrency model (read before changing code)
- `docs/STANDARDS.md` — mandatory typing, naming, error-handling, fs, security, testing, and commit standards for humans and AI agents
- `docs/CODE_REVIEW.md` — verified P0/P1/P2/P3 defects and the recommended fix sequence
