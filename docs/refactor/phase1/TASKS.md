# Phase 1 Task Breakdown — agent-executable

> Written for engineers and AI agents executing the phase-1 standards refactor.
> Read [REFACTOR-PLAN.md](./REFACTOR-PLAN.md) (scope guard + preserved contracts) and
> [CONVENTIONS.md](./CONVENTIONS.md) (standard) **before** starting any task.
> Branch: `refactor/phase1-standards`. Tasks are ordered; execute sequentially; one task = one commit (unless stated).

## Global do-not list (applies to every task)

1. **Do not change runtime behaviour.** No edits to emitted strings, regexes, status numbers,
   option names, env vars, message texts, command IDs, settings keys, CLI flags, or file layouts
   of build output.
2. **Do not touch generated/output paths:** `src/rules.ts`, `lib/**`, `scripts/lib/**`,
   `hbuilderx-plugin/lib/**`, `vscode-macle-uni-mp/lib/**`, `dist/**`, `*.vsix`, `index.js` (root legacy file).
3. **Do not fix deferred defects** (REFACTOR-PLAN §2 out-of-scope table), even if they look trivial.
4. **Do not rename public identifiers:** `uniMaclePlugin`, `uniMaclePlugin.h5`, `uniMacleH5Plugin`,
   `MacleReporter`, exported transformer names, `MaclePluginOptions` fields.
5. **Do not introduce runtime dependencies** or add entries to npm `files`.
6. Every task ends with `npm run verify` green (after T3 exists; before that: build + test).
7. Golden tests (T2) must pass unchanged after every subsequent task. If they fail, stop and
   revert — do not "update the golden files" to make a refactor pass.

## Task list

### T0 — Branch + baseline ✅ (done at plan approval)
Branch `refactor/phase1-standards` from `feature/h5-macle-converter@58f0355`. Baseline recorded:
build exit 0, 14/14 tests, pack 80 files/72.4 kB, strict-flag deltas in REFACTOR-PLAN Appendix A.

### T1 — Documentation (this directory)
Files: `docs/refactor/phase1/{REFACTOR-PLAN,CODEBASE-MAP,CONVENTIONS,TASKS}.md`; root `AGENTS.md`
(fix stale "no test script" claim; add pointer to this directory and CONVENTIONS); root `README.md`
(remove stray `hhahs` typo line only).
Commit: `docs: add phase-1 refactor plan, codebase map, conventions, and task breakdown`.

### T2 — Golden characterization tests (safety net)
Files: `tests/golden/golden.test.cjs`, `tests/golden/fixtures/**` (inputs),
`tests/golden/expected/**` (expected outputs), `package.json` script `test:golden:update`.
- Fixtures cover: `transformWxmlToMaml` (directives, `<wxs>`, dynamic events, comments,
  mustache passthrough), `transformWxssToMass` (+`rem2rpx` number/false, `injectAppMassFixes`),
  `transformJsToMacle` (wx rename incl. `globalThis.wx`/`wx.$cache`, local `ma` anti-shadow,
  `Component()` wrapper, adapters for `login`/`getSystemInfoSync`/`request`, selector-query patch
  injection, Babel-skip fallback on a syntax-error input), and one `plugin.generateBundle` bundle
  snapshot (`.wxml`/`.wxss`/`.wxs`/`.js`/`project.config.json`/`.json` set, with
  `isAutoOpenReport: false`).
- Expected outputs are **generated from the current pre-refactor build** (`lib/` at `58f0355`),
  committed, and never regenerated during phase 1. The update script is for future phases only.
- Wire into `npm test` (node --test picks up `tests/*.test.cjs` — keep the glob).
Done when: `npm test` passes with goldens included; commit
`test: add golden characterization tests frozen to pre-refactor behaviour`.

### T3 — Dev tooling + CI
Files: `eslint.config.mjs` (flat config, typescript-eslint, type-checked where the project allows;
ignores: `lib/`, `scripts/lib/`, `hbuilderx-plugin/lib/`, `vscode-macle-uni-mp/lib/`, `dist/`,
`src/rules.ts`, `tests/golden/expected/`, `index.js`), `.prettierrc.json`, `.prettierignore`,
`.github/workflows/ci.yml`, `package.json` scripts `lint`, `format`, `verify`,
`typecheck` (runs all four `tsc -p` typechecks), dev deps in `devDependencies` only.
CI: Node 20/22/24 matrix, `npm ci`, `npm run verify`, `npm pack --dry-run`.
No source edits in this task (lint may report existing violations — configure rules to current
reality: severity `warn` for style-level rules to be cleaned by T11, `error` for correctness rules
like `no-unused-vars` after auto-fixables are fixed in-task).
Commit: `ci: add eslint, prettier, verify script, and github actions pipeline`.

### T4 — TypeScript strict flags
Files: `tsconfig.json`, `tsconfig.scripts.json`, `hbuilderx-plugin/tsconfig.json`,
`vscode-macle-uni-mp/tsconfig.json` + the minimal source fixes (counts in REFACTOR-PLAN Appendix A):
- All four projects: `noUnusedLocals`, `noUnusedParameters`, `noImplicitOverride`,
  `noFallthroughCasesInSwitch` (extension needs 4 small fixes).
- core/scripts/hbuilderx: also `noUncheckedIndexedAccess` (4 fixes) + `exactOptionalPropertyTypes`
  (2 fixes). Extension: defer the last two (document in REFACTOR-PLAN Appendix A).
Fixes must be typing-only (narrowing, non-null assertions with comment, `?.`) — no logic edits.
Commit: `build: enable stricter typescript flags with minimal fixes`.

### T5 — Split `src/index.ts` into `src/plugin/`
Files: new `src/plugin/out-dir.ts`, `src/plugin/project-config.ts`, `src/plugin/assets.ts`,
`src/plugin/mp-plugin.ts`; `src/index.ts` becomes the factory + `.h5` wiring (~60 lines).
- Pure moves: `resolveMacleOutDir`, `transformProjectConfig`, `STATIC_DIR`,
  `moveLeakedWeixinFiles`, `renameBundleAsset` move verbatim (bodies byte-identical; only imports
  adjust). Keep `process.env` mutation exactly where it is today (in `resolveMacleOutDir`).
- Hook wiring (including `generateBundle` order of branches and `closeBundle` await order) moves
  verbatim into `mp-plugin.ts`.
- Export shape unchanged; `lib/index.js` API identical (verify via goldens + existing tests).
Commit: `refactor: split vite plugin entry into plugin modules`.

### T6 — Split `src/transformers/script.ts`
Files: new `src/transformers/runtime-patches.ts` (`MACLE_SQ_PATCH_CODE`, `MACLE_PAGE_PATCH_FN`
moved **byte-identical**), `src/transformers/wx-rename.ts`, `src/transformers/component-wrap.ts`,
`src/transformers/adapter-inject.ts`; `script.ts` keeps `transformJsToMacle` as the composer.
- Visitor functions move verbatim; shared small helpers (`isIdentifier`, `isMemberExpression`,
  `parseExpression`, `recordLine`) go to `src/transformers/babel-utils.ts`.
- No AST construction changes, no visitor-order changes, no option changes.
Commit: `refactor: split script transformer into focused modules`.

### T7 — Reporter named constants
Files: `src/reporter.ts` (+ `src/types.ts` if a type moves).
- Named constants for report statuses (1=fully, 2=partial, 3=unsupported) and record-type
  discriminators; values and the `'templete'` spelling unchanged (`// CONTRACT:` comments added).
- Extract the `ReportSummary`/payload assembly into a small pure function if it stays trivial —
  no structural reporter split in phase 1.
Commit: `refactor: name report status constants and annotate contract`.

### T8 — Split `vscode-macle-uni-mp/src/extension.ts`
New files: `vscode-macle-uni-mp/src/commands.ts`, `src/toolkit/{download,extract,install}.ts`,
`src/simulator/{resolve,launch,reload,env}.ts`, `src/build/{runners,watchers,output-signature}.ts`.
- Pure moves grouped by responsibility; module-level mutable state (`buildProcess`,
  `simulatorProcess`, `pureMacleWatcher`, `pureMacleRebuildTimer`, `isPureMacleRebuilding`,
  `pendingPureMacleRebuild`, `toolkitInstallPromise`, `statusBarItem`) moves into the owning
  module behind small get/set functions; `activate`/`deactivate` stay in `extension.ts` as wiring.
- No changes to: command IDs/titles, settings keys, dialog texts, env-var construction, spawn
  args, ports, timeouts, the CDP reload protocol, globalState keys.
- Enable the two deferred extension flags at the end of this task **only if** the 25
  `noUncheckedIndexedAccess`/`exactOptionalPropertyTypes` fixes are purely mechanical; otherwise
  leave deferred and note it in REFACTOR-PLAN Appendix A.
Commit(s): split by area
(`refactor(ext): extract toolkit`, `refactor(ext): extract simulator`, `refactor(ext): extract build pipeline and commands`).

### T9 — CLI dedup
Files: new `bin/lib/run-uni.js`, `bin/uni-macle.js`, `bin/uni-macle-h5.js` become thin callers.
- Extracted function takes `{platform, customPlatform, uniArgs, mode}`; env construction and
  `spawn(..., {stdio:'inherit', shell:true})` semantics byte-identical. **No error handler added**
  (deferred defect).
Commit: `refactor: deduplicate cli wrappers into shared runner`.

### T10 — Dead-code removal (grep-proven, one commit each)
Candidates to *check* (remove only with zero references across all four projects + tests + build
scripts): unused exported helpers, unused interface fields never read, `scripts/` helpers unused
since the cjs migration. Each removal commit message lists the grep command used. If a candidate
turns out referenced: skip silently and note in the commit body of the final task.

### T11 — Format pass
Run `npm run format`; single commit `chore(format): apply prettier across sources`; append the
commit hash to `.git-blame-ignore-revs`. No manual edits mixed into this commit.

### T12 — Final verification + summary
1. `npm run verify` green; `npm test` 14+N golden tests green.
2. `npm pack --dry-run` file list identical to baseline (80 files; size may shift only from
   `dist/`-independent sources — investigate any file-count change).
3. Consumer parity: in `../transaction-history-miniapp` run the macle dev build before/after
   comparison (`diff -r dist/dev/mp-macle` excluding `macle-report/`) — zero differences expected.
4. Update CODEBASE-MAP if any module path changed; write a phase-1 summary (what moved, deltas,
   deferred items still open) into REFACTOR-PLAN §7 "Outcome".
Commit: `docs: record phase-1 outcome`.

## Definition of done (phase 1)

- All tasks T0–T12 committed; `npm run verify` green; CI green on the branch.
- Golden tests prove byte-identical transformer/plugin behaviour vs `58f0355`.
- No deferred defect was fixed; no public contract changed; `npm pack` contents unchanged.
- Docs directory reflects the final structure (CODEBASE-MAP updated).
