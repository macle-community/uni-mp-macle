# Agent Guide

## Project layout

- `src/` contains the TypeScript Vite plugin, compatibility reporter, rules, and WXML/WXSS/JavaScript transformers.
- `scripts/extract-rules.ts` regenerates `src/rules.ts` from the legacy root `index.js`.
- `hbuilderx-plugin/` contains the HBuilderX extension and its separate TypeScript build.
- `lib/`, `scripts/lib/`, and `hbuilderx-plugin/lib/` are generated build output. Edit their TypeScript sources instead.
- `bin/uni-macle.js` and `bin/uni-macle-h5.js` are the published CLI wrappers.
- `vscode-macle-uni-mp/` contains the VS Code extension ("Telebirr miniapp dev kit") with its own TypeScript build.
- `docs/refactor/phase1/` documents the coding standard, the codebase map, and the phase-1 task breakdown.

## Development

- Install dependencies with `npm install`.
- Run `npm run build` to type-check and compile the plugin, rules generator, and HBuilderX extension.
- Run `npm test` (node --test, includes the golden characterization tests under `tests/golden/`).
- Run `npm run verify` for the full gate: lint + typecheck + tests + build.
- Run `npm run extract-rules` only when intentionally refreshing the compatibility rules from root `index.js`; it overwrites `src/rules.ts`.
- `npm pack --dry-run` checks the main package contents. For the HBuilderX extension, use `npm pack --dry-run ./hbuilderx-plugin`.

## Change guidance

- Follow the coding standard in `docs/refactor/phase1/CONVENTIONS.md`; module responsibilities are mapped in `docs/refactor/phase1/CODEBASE-MAP.md`.
- Keep transformer changes focused and preserve the existing conversion/report behavior unless the task calls for a behavior change.
- Golden tests under `tests/golden/` freeze current transformer/plugin output; if they fail after a change, the change altered behavior — stop and reconcile with the task owner before regenerating.
- When changing package entry points or generated files, verify the corresponding build and package configuration too.
- Do not manually edit generated output under `lib/` or the generated `src/rules.ts`.
