# Phase 1 — Standards-Driven Refactor Plan

Status: **in progress** · Branch: `refactor/phase1-standards` (from `feature/h5-macle-converter` @ `58f0355`) · Owner: compiler team

> Read this together with [CODEBASE-MAP.md](./CODEBASE-MAP.md), [CONVENTIONS.md](./CONVENTIONS.md) and [TASKS.md](./TASKS.md).

## 1. Why this phase exists

A full audit (every hand-written source line, empirical defect verification, and a study of the
official Macle OpenDoc contract) found the compiler architecturally sound but structurally fragile:
one 2,988-line extension module, runtime patches embedded as string literals, magic numbers on
load-bearing contracts, no lint/format/CI, and no tests that would catch an accidental behaviour
change during refactoring.

Phase 1 fixes the *structure and the standard* only. Behaviour, output bytes, and public contracts
do not change. All functional defects are catalogued and deliberately deferred.

## 2. Scope guard

### In scope

- Splitting oversized modules into single-responsibility modules (pure moves).
- Naming and typing improvements that do not alter runtime behaviour.
- Dead-code removal, only with a committed grep-proven zero-reference check, one commit each.
- Dev-only tooling: ESLint + typescript-eslint, Prettier, GitHub Actions CI, `npm run verify`.
- TypeScript strictness flags (see appendix for measured deltas).
- Golden/characterization tests that freeze current behaviour *before* any refactor.
- Documentation (this directory, `AGENTS.md` corrections, README typo fixes).

### Out of scope (deferred defect list — do not "fix" these here)

| Deferred item | Why deferred |
| --- | --- |
| Missing target guard in `generateBundle` (plain `mp-weixin` builds get rewritten) | behaviour change |
| `uni.*` adapter bypass (uni-app runtime snapshots `wx` before call-site rewrites apply) | architecture change (runtime shim phase) |
| Template scanner corrupts attribute values / `capture-bind:` / `{{a > b}}` | behaviour change (new scanner phase) |
| Style transformer rewrites `rem` inside comments; nested `page{}` misdetection | behaviour change |
| Script transformer renames declarations (`class A { wx() {} }`) | behaviour change |
| Per-call-site runtime-patch duplication / no AST caching | perf change (runtime phase) |
| CLI: no spawn `error` handler; non-`build` args silently dropped | behaviour change |
| H5: `Date.now()` appid fallback; absolute paths in `.macle.config.json`; DevToolkit-relative JSSDK candidates | output change |
| Hardcoded personal paths in the VS Code extension / H5 candidates | behaviour change (config-driven phase) |
| `.vsix` binaries tracked in git | repo policy change (separate approval) |
| Reporter/viewer rework, `report.json`, own viewer | phase 3 |
| Rules typing overhaul, workspace restructuring | phase 3 |

Rule of thumb for every task in [TASKS.md](./TASKS.md): **if a diff could change one emitted byte of
a Macle build, a report payload, a CLI flag, or a settings key, it does not belong in phase 1.**

## 3. Preserved contracts (the "do not break" list)

1. Package entry: `lib/index.js`, `export = uniMaclePlugin`, `uniMaclePlugin.h5` static property,
   `MaclePluginOptions` field names (`es5`, `forceMacleOutDir`, `h5`, `isAutoOpenReport`, `lan`,
   `rem2rpx`, `sourceMaps`, `viewTemplateDir`).
2. Bins `uni-macle` / `uni-macle-h5` names, env vars (`UNI_PLATFORM`, `UNI_CUSTOM_PLATFORM`,
   `UNI_OUTPUT_DIR`, `NODE_ENV`) and the exact `uni` invocation.
3. Report payload: `window.pageData = {transforms, apisLineMap, tableInfo, opening, concept}`,
   `window.ideLan`, record discriminators `templete | jsModular | jsonModular | wxssModular`
   (**`templete` is a typo but is load-bearing — the vendor HTML viewer matches on it**),
   report statuses 1/2/3, summary keys `modelAll/completely/partial/notsupport`.
4. Generated files are never hand-edited: `src/rules.ts` (regenerate via `npm run extract-rules`
   only), everything under `lib/`, `scripts/lib/`, `hbuilderx-plugin/lib/`.
5. Build-script-referenced paths stay: `src/index.ts` (esbuild entry in `scripts/build-vscode.mjs`),
   `src/rules.ts` (output of `scripts/extract-rules.ts`), extension imports
   `../../src/rules` + `../../src/component-docs` (until phase 3 introduces workspaces).
6. VS Code extension: command IDs, setting keys, activation events, message texts, and the
   `node_modules/.cache/macle-uni-mp.cjs` injection + byte-sync mechanism.
7. Import style per project (see CONVENTIONS §4): CJS core uses `import x = require()`;
   the extension (esbuild-bundled) uses `import x from 'node:fs'`. Do not churn between them.

## 4. Branch and commit policy

- One branch: `refactor/phase1-standards`. No force-push, no rebase of shared branches.
- Conventional commits, one logical task per commit (`refactor:, test:, chore:, docs:, ci:`).
- The Prettier format pass is a single isolated `chore(format):` commit, registered in
  `.git-blame-ignore-revs`.
- Nothing is pushed without an explicit request.
- Rollback: every task is a separate commit; revert per commit if golden tests fail.

## 5. Verification model

- `npm run verify` = lint + 4×`tsc -p` typecheck + `npm test` + `npm run build`. Green at every
  task boundary.
- Golden tests (T2) pass byte-identically before and after every split — this is the formal proof
  of behaviour preservation.
- `npm pack --dry-run` file list identical to baseline (80 files / 72.4 kB at `58f0355`).
- Consumer parity build (T12): build `../transaction-history-miniapp` before T5 and after T12;
  `diff -r dist/dev/mp-macle` must show no differences outside `macle-report/`.

## 6. Baseline record (branch point `58f0355`)

- `npm run build`: exit 0 (4 tsc targets + esbuild bundling).
- `npm test`: 14/14 pass (`node --test tests/*.test.cjs`).
- `npm pack --dry-run`: exit 0, 80 files, 72.4 kB.
- Consumer build exists at `../transaction-history-miniapp/dist/dev/mp-macle` (dev vendor.js
  224,833 B → 239,838 B transformed) — parity reference.

## Appendix A — TypeScript strictness deltas (measured 2026-12-09, `tsc --noEmit`)

Error counts introduced by each flag, per project:

| Flag | core | scripts | hbuilderx | vscode ext |
| --- | --- | --- | --- | --- |
| `noUnusedLocals` | 0 | 0 | 0 | 3 |
| `noUnusedParameters` | 0 | 0 | 0 | 1 |
| `noImplicitOverride` | 0 | 0 | 0 | 0 |
| `noFallthroughCasesInSwitch` | 0 | 0 | 0 | 0 |
| `noUncheckedIndexedAccess` | 3 | 0 | 1 | 22 |
| `exactOptionalPropertyTypes` | 2 | 0 | 0 | 3 |

Decision (T4): enable `noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride`,
`noFallthroughCasesInSwitch` in all four projects; enable `noUncheckedIndexedAccess` +
`exactOptionalPropertyTypes` in core/scripts/hbuilderx (6 small fixes). The extension gets the
first four flags now; `noUncheckedIndexedAccess`/`exactOptionalPropertyTypes` are deferred there
to the T8 split (fix alongside, enable at the end of T8 if the 25 fixes land cleanly, else record
as phase-2 follow-up).

## Appendix A2 — ESLint scope constraint (T3)

`typescript-eslint` does not support TypeScript 7 (peer `>=4.8.4 <6.1.0`; hard error at runtime:
"typescript-eslint does not support TS 7.0", upstream tracking typescript-eslint#10940). This repo
compiles with TypeScript 7.0.2, so ESLint is configured for JavaScript sources only and the
TypeScript correctness gate is the strict `tsc` flag set (Appendix A). `.npmrc` pins
`legacy-peer-deps=true` so future dependency additions do not trip the same peer conflict.
Revisit both when typescript-eslint ships TS 7 support.

## Appendix B — Where the deferred defects are documented

Full defect analysis with reproduction evidence: conversation audit (2026-12-09); summarized
deferred table above. Phase 2 (correctness) and phase 3 (runtime shim + typed rules + reporter)
will pick them up from this table.
