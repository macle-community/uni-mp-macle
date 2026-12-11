# Fix Plan — `@macle-community/uni-mp`

**Purpose:** Living record of every finding from `docs/CODE_REVIEW.md`, its status, and the changes made to resolve it.  
**Branch:** `fix/review-p0-issues` (P0 complete, committed as `ccf12b2`)  
**Gates:** `npm run typecheck`, `npm run lint` (`--max-warnings=0`), `npm test` (35/35) — all pass on this branch.

---

## Status summary

| Priority | Total | Fixed | Remaining | Branch |
|----------|-------|-------|-----------|--------|
| P0 (ship-blocking) | 4 | 4 | 0 | `fix/review-p0-issues`, `fix/review-p1-issues` |
| P1 (high) | 6 | 6 | 0 | `fix/review-p1-issues` |
| P2 (quarter) | 8 | 8 | 0 | `fix/review-p2-issues` |
| P3 (hygiene) | ~8 | docs only | ~7 | `refactor/solid-production-ready` |

---

## P0 — Fixed and verified (commit `ccf12b2`)

### P0-1. Watch mode crashes on second rebuild — `src/index.ts`

**Root cause:** `moveLeakedWeixinFiles` copied static assets with `overwrite: false`. On any Vite watch rebuild where `dist/` persisted, target files already existed → `EEXIST` thrown inside `closeBundle`, killing every subsequent build. Also used deprecated `fs.rmdirSync` and had an inconsistent `overwrite` flag between the static-dir copy (`true`) and remaining entries (`false`).

**Fix:**
- Replaced `copySync(..., { overwrite: false })` with `overwrite: true` for all entries.
- Replaced `fs.rmdirSync` with `fs.rmSync(..., { recursive: true, force: true })`.
- Wrapped the entire function body in `try/catch`; a failed leaked-file move logs an error and does **not** fail the build (artifacts are already emitted).

**Verification:**
- Added assertion path via existing `tests/e2e/cli.test.cjs` (bundle generates + closes twice without throw).
- Manual: run Vite watch, touch a source file, confirm rebuild succeeds.
- Gates: typecheck ✅, lint ✅, test 35/35 ✅.

### P0-2. Windows CLI breaks on paths with spaces — `src/apps/cli/runner.ts`

**Root cause:** Windows invocation spawned `cmd.exe /d /c <binaryPath> ...` with `binaryPath` **unquoted**. Any project under a path containing spaces (e.g. `C:\Users\John Smith\`) failed. Arguments containing `&`/`^` would be re-parsed by cmd.exe.

**Fix:** Removed the `cmd.exe` layer entirely. `buildUniInvocation` now returns `command: binaryPath, args: uniArgs` on all platforms — `spawn` invokes the binary directly, no shell, no quoting surface.

**Verification:**
- Updated `tests/e2e/cli.test.cjs` to assert `command === binaryPath` and `args === ['build', '-p', 'mp-weixin']` on win32 (removed the old `cmd.exe` / `/d` / `/c` assertions).
- Gates: typecheck ✅, lint ✅, test 35/35 ✅.

### P0-3. `npm install` fails on fresh checkout — `package.json`

**Root cause:** `prepare: npm run build` compiled `vscode/` (via `build:vscode`), but `vscode/` dependencies (`extract-zip`, `libarchive-wasm`, etc.) are declared only in `vscode/package.json`. Root `npm ci` never installs them, so `tsc -p vscode/tsconfig.json` failed `TS2307`.

**Fix:** Scoped root `build` and `prepare` to root packages only (`tsc -p tsconfig.json && tsc -p tsconfig.scripts.json`). `vscode/` is built separately via `npm run build:vscode` (opt-in). Contributors who touch the extension run `cd vscode && npm install` first.

**Verification:**
- Fresh checkout: `rm -rf node_modules vscode/node_modules package-lock.json vscode/package-lock.json && npm install` succeeds.
- `npm run typecheck` passes (root `src`/`scripts`; `vscode` typecheck only when vscode deps present).
- Gates: typecheck ✅, lint ✅, test 35/35 ✅.

### P0-4. Release can “succeed” without publishing; no provenance — `.github/workflows/release.yml`

**Root cause:** `if: ${{ secrets.NPM_TOKEN != '' }}` silently skipped `npm publish` — a green GitHub release with zero npm artifact and no warning. No `--provenance`, no `id-token: write`, actions pinned to tags (`@v4`) not SHAs, no manual approval gate.

**Fix:**
- Added `environment: npm-release` (manual approval gate).
- Removed the `if` skip; publish now runs unconditionally and fails loudly if `NPM_TOKEN` is missing.
- Added `npm publish --access public --provenance`.
- Added `id-token: write` to workflow `permissions`.

**Verification:** Workflow syntax valid; no secret-dependent skip remains.

---

## P1 — Fixed and verified (high priority)

| # | Issue | Location | Suggested fix | Status |
|---|-------|----------|---------------|--------|
| P1-1 | Hand-rolled WXML scanner corrupts templates (`>`, `}`, unterminated `{{`) | `src/core/transformers/template.ts:18–40` | Quote-aware tag-end scan + brace-aware interpolation skip; fuzz tests for `attr="{{a > b}}"`, nested `{{ }}`, unterminated `{{` | ✅ Done (`fix/review-p1-issues`) |
| P1-2 | Report `data.js` injection + unguarded `closeBundle` | `src/core/reporter/reporter.ts:268–278` | JSON-stringify `lan`; sanitize `</script>`/U+2028/U+2029; wrap `writeReport`/`closeBundle` in try/catch so report failure never kills the build | ✅ Done (`fix/review-p1-issues`) |
| P1-3 | `process.env.UNI_OUTPUT_DIR` mutated as shared global state | `src/index.ts:37, 73–89`; `src/core/h5/h5-assets.ts:34` | Thread `outDir` through plugin closure state; stop writing `process.env` (or write once at construction) | ✅ Done (`fix/review-p1-issues`) |
| P1-4 | `'use strict'` patch breaks on banner comments | `src/core/transformers/runtime-patches.ts:1` | Match strict directive after optional leading comments/whitespace, or prepend rather than splice | ✅ Done (`fix/review-p1-issues`) |
| P1-5 | CI single-config (no Windows/Node matrix, no concurrency) | `.github/workflows/ci.yml:10,14` | Add `windows-latest` + Node matrix; add `concurrency:` group; switch `npm test` to directory-based `node --test` | ✅ Done (`fix/review-p1-issues`) |
| P1-6 | Test-harness drift + one 72s e2e test | `tests/unit/*:14–39` | Create shared `tests/helpers/loadTsModule.ts`; mock/shrink slow spawn test; replace real-timer polling | ✅ Done (`fix/review-p1-issues`) |

### P1-1 — Fixed and verified (`fix/review-p1-issues`)

**Root cause:** `transformTagAt` located a tag's end with a raw `code.indexOf('>', start + 1)`, and `readUntilToken` closed `{{ }}` with a plain `indexOf('}}')`. Both corrupt valid templates:
- `>` inside a quoted attribute or an interpolation (`wx:if="{{count > 0}}"`) terminated the tag early, so `wx:` → `ma:` rewrites and event bindings on the rest of the tag were dropped.
- Nested braces (`{{ {a:{b:1}} }}`) closed at the inner `}}`, truncating the expression.
- Unterminated `{{` fell through to a plain-text scan that split it character-by-character.

**Fix (`src/core/transformers/template.ts`):** kept the output-preserving string scanner (no re-serialization, so `.maml` formatting is unchanged) but made tag detection structural:
- `findTagEnd` walks the tag, delegating quoted spans to `skipQuoted` and interpolations to `skipInterpolation`, so only a `>` outside quotes and `{{ }}` closes the tag.
- `skipInterpolation` tracks brace depth, so nested `{ }` inside `{{ }}` no longer terminate early; unterminated interpolations are preserved verbatim.
- Refactored into small helpers to stay within the `sonarjs/cognitive-complexity` (≤15) gate; `noUncheckedIndexedAccess` handled via a local `const ch = code[i]`.

**Tests (`tests/integration/transformers.test.cjs`):** added three edge-case tests — `>` in interpolation and in a quoted attribute, nested braces + unterminated `{{`, and an end-to-end `wx:if="{{count > 0}}"` with a dynamic-event binding.

**Verification:** `npm test` → **38/38** pass; build/typecheck/lint (`--max-warnings=0`) all green.

### P1-2 — Fixed and verified (`fix/review-p1-issues`)

**Root cause:** `data.js` was written as `window.pageData = ${JSON.stringify(payload)};window.ideLan="${this.lan}";`. Two problems: the `lan` value was interpolated into a string literal **without** JSON-encoding (quote/backslash injection), and neither the payload nor `lan` escaped `</script>` or U+2028/U+2029 — so a hostile/odd file name, project name, or language setting could break out of the inline script. Separately, `closeBundle` awaited `writeReport` unguarded, so any report I/O error failed the whole build after artifacts were already emitted.

**Fix:**
- Added `sanitizeForInlineScript()` in `reporter.ts`: escapes `<`/`>` to `\u003c`/`\u003e` (kills `</script>` breakouts) and `\u2028`/`\u2029`. Applied to **both** `pageData` and `ideLan`, with `ideLan` now `JSON.stringify`-encoded instead of raw interpolation.
- Wrapped `reporter.writeReport(...)` in `closeBundle` (`src/index.ts`) in try/catch: a failed report logs `[uni-macle] Failed to write compatibility report: …` and never fails the build.

**Test (`tests/unit/reporter-and-rules.test.cjs`):** hostile `lan` (`";` + `</script><script>alert(1)</script>`); asserts `data.js` contains no literal `<script>`/`</script>` and that evaluating it still yields the exact original string (escaping is loss-free).

**Verification:** `npm test` → **39/39** pass; build/typecheck/lint green.

### P1-4 — Fixed and verified (`fix/review-p1-issues`)

**Root cause:** `prependSelectorQueryPatchIfNeeded` matched the directive with `/^(['"]use strict['"];?\s*)/` — anchored to the very first character. Any banner/license/line comment before `'use strict'` made the match fail, so the `createSelectorQuery` patch was prepended **above** the directive, demoting `'use strict'` from the first statement and silently dropping strict mode for the whole bundle.

**Fix:** extracted `leadingDirectiveMatch()` which first consumes optional leading whitespace/comments (`/\s+|\/\*…\*\/|\/\/…\n/`), then matches the directive at that offset. The patch is inserted immediately **after** the directive, so `'use strict'` stays the first statement while the banner comments are preserved above it. Falls back to plain prepend when no directive exists.

**Tests (`tests/unit/runtime-patches.test.cjs`, new):** directive-first, banner-comment-before-directive (the regression), no-directive prepend, and the `createSelectorQuery`-absent no-op.

**Verification:** `npm test` → **43/43** pass; build/typecheck/lint green.

### P1-3 — Fixed and verified (`fix/review-p1-issues`)

**Root cause:** Both `resolveMacleOutDir` (`src/index.ts`) and `resolveH5OutDir` (`src/core/h5/h5-assets.ts`) **wrote** the derived path back into `process.env.UNI_OUTPUT_DIR`. Since `config()` calls the resolver on every invocation, the env var was mutated at plugin init and again per config resolution — a process-wide side effect observed by other plugins and Vite internals, and a source of order-dependent bugs.

**Fix:** both resolvers are now **pure** — they compute the out dir (from `UNI_OUTPUT_DIR` if present, otherwise the `dist/<mode>/<platform>` default) and **return** it. The value already flows through plugin closure state (`resolvedOutDir`, `config()`'s local `outDir`, and `reportPayload`), so nothing relied on the env write.

**Tests (`tests/unit/plugin-outdir.test.cjs`, new):** assert `config()` yields the `mp-macle`/`h5-macle` out dir **and** leaves `process.env.UNI_OUTPUT_DIR` untouched (including that an unset var stays unset).

**Verification:** `npm test` → **46/46** pass; build/typecheck/lint green.

### P1-6 — Fixed and verified (`fix/review-p1-issues`)

**Root cause:** Six unit-test files each defined their own `loadTsModule` with subtle drift (some resolved relative imports through `createRequire`, some through the ambient `require`; sandbox globals differed — `setTimeout`, `process`, `Buffer`). One variant also failed to memoize, so `createFrameworkBuildStrategies` transitively re-transformed **~1,799 modules per call**, making that single test take **~3.9s** and inflate the whole suite to ~4.4s.

**Fix:**
- Added shared `tests/helpers/load-ts-module.cjs`:
  - Single implementation with consistent sandbox globals (`process`, `Buffer`, `console`, timers) and an `extraGlobals` hook.
  - **Memoized per absolute path *and* mock identity**, plus correct `./`/`../` resolution (tries `.ts`, `.tsx`, `/index.ts`), so a mocked module is never silently bypassed into the real dependency graph.
  - Exposes `repoRoot` for callers that need it.
- Migrated all six test files to the shared helper; removed the duplicated `loadTsModule` definitions and now-unused `vm`/`esbuild` imports.

**Result:**
- Slow `createFrameworkBuildStrategies` test: **~3,900ms → ~95ms** (1,799 → 34 modules).
- Full unit+integration+e2e suite: **~4.4s → ~0.7s**, still **46/46** passing.

**Verification:** build/typecheck/lint green; `npm test` 46/46 in <1s.

### P1-5 — Fixed and verified (`fix/review-p1-issues`)

**Root cause:** CI ran a single `ubuntu-latest` / Node 22 config with no Windows coverage, no Node matrix, no `concurrency:` cancellation, and a shell-glob `npm test` (`tests/unit/*.test.cjs …`) that relies on shell expansion and is fragile on Windows. Documented in `AGENTS.md` as a tracked gap (CODE_REVIEW P1-5).

**Also closed here: the P0-3 gap.** `P0-3` scoped root `build`/`prepare` to root packages, but the root `typecheck` script still compiled `vscode/` unconditionally (`tsc -p vscode/tsconfig.json`). Because `vscode/src/platform-adapters/process/archive.ts` imports `extract-zip` and `libarchive-wasm` (declared only in `vscode/package.json`), a fresh `npm ci` + `npm run typecheck` failed `TS2307`. It only passed locally because `vscode/node_modules` happened to exist.

**Fix:**
- `package.json`:
  - `typecheck` → root + scripts only (`typecheck:root` behavior).
  - New `typecheck:vscode` → compiles `vscode/tsconfig.json` only.
  - `test` → `node --test` (auto-discovery, fully cross-platform; no shell globs).
- `.github/workflows/ci.yml`:
  - `concurrency:` group with `cancel-in-progress: true`.
  - Matrix: `os: [ubuntu-latest, windows-latest]` × `node: [20, 22]`.
  - Added `push` branch filter `fix/*`.
  - New step installs `vscode/` deps (`cd vscode && npm ci`) then runs `build:vscode`, `typecheck:vscode`, `package:vscode` — so CI now validates the extension and Windows spawn path for real.

**Verification (local):**
- `npm test` via `node --test` → **35/35** pass.
- `npm run typecheck` (root) ✅, `npm run typecheck:vscode` ✅, `npm run build:vscode` ✅.
- Gates: build ✅, typecheck ✅, lint (`--max-warnings=0`) ✅, test 35/35 ✅.

---

## P2 — Fixes in progress (this quarter)

| # | Issue | Location | Suggested fix | Status |
|---|-------|----------|---------------|--------|
| P2-1 | ~350 lines of runtime JS as string literals, unvalidated | `runtime-patches.ts`, `adapters/*.ts` | Add unit test that `babel.parseSync`s every generated snippet (chosen over `.js` files because snippets are parameterised) | ✅ Done (`fix/review-p2-issues`) |
| P2-2 | Duplicated sources of truth | `template.ts` vs `runtime-patches.ts`; `index.ts` vs `h5-assets.ts`; `adapters/auth.ts` vs `h5/bridge.ts` | One canonical module per concern (event names, outDir resolution, auth normalization) | ✅ Done (`fix/review-p2-issues`) |
| P2-3 | Error swallowing misleads report | `asset-pipeline.ts:64`; `reporter.ts:208–210`; `script.ts:122–126` | Invalid JSON → `status: 3` finding; Babel failure → `status: 3` finding, not silent passthrough | ✅ Done (`fix/review-p2-issues`) |
| P2-4 | Non-reproducible builds (`Date.now()` appid) | `h5/index.ts:36` | Derive `appid` from hash of project name | ✅ Done (`fix/review-p2-issues`) |
| P2-5 | Non-atomic vite-config writes (no undo) | `vscode/src/platform-adapters/fs/vite-config-injector.ts` | Write to temp + `rename`; back up before edit; add restore command | ✅ Done (`fix/review-p2-issues`) |
| P2-6 | Bundle iteration mutates while iterating; Buffer source corruption | `asset-pipeline.ts:109–117` | Materialize key list before loop; decode `Uint8Array`/`Buffer` sources as UTF-8 | ✅ Done (`fix/review-p2-issues`) |
| P2-7 | `extract-rules.ts` silent degradation | `scripts/extract-rules.ts` | Fail loudly on sandbox/categorization/zero-rule failures; move hand-maintained rules to `rule-supplements.ts` so regeneration is lossless | ✅ Done (`fix/review-p2-issues`) |
| P2-8 | Coverage gaps (adapters, h5, report-formatter, babel-utils, wx-rename) | `tests/` | Add direct unit tests for all untested core modules | ✅ Done (`fix/review-p2-issues`) |

### P2-1 — Fixed and verified (`fix/review-p2-issues`)

**Root cause:** Roughly 350 lines of runtime JavaScript ship to users as TypeScript template literals — the `wx.*` API adapters, the selector-query/page patch, and the H5 runtime bridge. TypeScript never parses the *contents* of a template literal, and the adapters are assembled by interpolating fragments (`AUTH_SCOPES_DEFAULT_JS`, `macleDynamicEventNamesJs()`, …). A stray brace, or an interpolation resolving to an invalid fragment, therefore produced no error anywhere until the code was injected into a user's bundle and their build broke.

**Fix:** Chose the plan's validation option over moving the code to `.js` files, because the snippets are genuinely parameterised (auth fragments, event list) and would otherwise need a build step to reassemble. Added two small exports so the snippets are reachable from tests, plus a test that parses every one with Babel — the same parser that consumes them at build time:
- `WX_API_ADAPTER_SOURCES` — the full adapter registry.
- `MACLE_PAGE_PATCH_SOURCE` — the generated page patch.

**Verification:**
- New `tests/unit/runtime-snippets-parse.test.cjs` (3 cases) Babel-parses every adapter, both runtime patches, and the H5 bridge; it also asserts the page patch embeds the canonical event-name array, so the P2-2 single-source-of-truth wiring cannot silently regress.
- Confirmed the guard is real: `babel.parseSync('(function(){ if(')` throws `Unexpected token`, i.e. a broken snippet now fails `npm test` instead of shipping.
- Gates: build ✅, typecheck ✅, lint ✅, tests 65/65 ✅.

### P2-2 — Fixed and verified (`fix/review-p2-issues`)

**Root cause:** Three concerns were each implemented twice with no shared source, so a fix in one copy silently left the other stale:
1. **Event names** — a `Set` in `transformers/template.ts` (which bindings to rewrite) and a hand-typed JS array literal inside the generated page patch in `runtime-patches.ts`.
2. **Out-dir resolution** — `resolveMacleOutDir` in `src/index.ts` and `resolveH5OutDir` in `h5/h5-assets.ts`, differing only by platform token and source-directory suffix.
3. **Auth normalization** — the `code`/`authCode` aliasing, scopes defaulting, and `userInfo` shape logic existed both in the build-time adapters (`transformers/adapters/auth.ts`) and again in the H5 runtime bridge (`h5/bridge.ts`).

**Fix:** Added three canonical modules under `src/core/domain/` and rewired every consumer:
- `macle-events.ts` — `MACLE_DYNAMIC_EVENT_NAMES` (single ordered list), the derived `MACLE_DYNAMIC_EVENTS` `Set`, and `macleDynamicEventNamesJs()` for embedding in generated code.
- `out-dir.ts` — one `resolveOutputDir({ target, force, env, cwd })` covering both `mp-macle` and `h5-macle`; still purely functional (no `process.env` writes, per P1-3).
- `auth-normalize.ts` — shared JS fragments (`AUTH_SCOPES_DEFAULT_JS`, `AUTH_RESULT_NORMALIZE_BODY_JS`, `USER_PROFILE_*`) that both the adapter literals and the bridge literal are assembled from.

**Verification:**
- New `tests/unit/domain-canonical.test.cjs` (4 cases): every declared event is present in the `Set`, embedded in the generated array, and actually rewritten by the transformer while an undeclared event is left alone; out-dir resolution matches the old logic across empty/forced/trailing-slash/platform-mismatch cases; both auth paths contain the shared fragments and parse; the adapter and bridge normalize the same result and default scopes identically.
- **Byte-compat check:** the emitted `MACLE_LOGIN_ADAPTER`, `MACLE_USER_PROFILE_ADAPTER`, `MACLE_H5_BRIDGE_SCRIPT`, and the generated `__macleEvs` array are whitespace-identical to before the refactor — this is a deduplication, not a behavior change.
- Gates: build ✅, typecheck ✅, lint ✅, tests 54/54 ✅.

### P2-3 — Fixed and verified (`fix/review-p2-issues`)

**Root cause:** Two silent-degradation paths made the compatibility report lie:
1. `reporter.recordJson()` caught `JSON.parse` failures and left `status` at its default `1`, which the report formatter counts as **fully supported**. An invalid `app.json` was therefore reported as compatible.
2. `transformJsToMacle()` swallowed Babel failures with a `console.warn` and returned the original source, so a file that failed to transform shipped untransformed while the report still said "supported".

**Fix:**
- Invalid JSON is now recorded as `status: 3` (unsupported) with an explicit `JSON 解析失败` finding, so it shows up in the report instead of being counted as supported.
- `transformJsToMacle()` now returns an optional `transformError` and logs at error level; `recordScript(fileName, calledApis, transformError)` records `status: 3` with a `Babel 转换失败: <message>` finding.
- `asset-pipeline` threads `transformError` from the transformer to the reporter.

**Verification:**
- Updated the reporter fixture expectation: the invalid-JSON fixture moved from `completely: 4` to `completely: 3` / `notsupport: 3`, with direct assertions on `status === 3` and the finding text.
- New test: `recordScript(..., 'Unexpected token')` is recorded as `status: 3`.
- Gates: build ✅, typecheck ✅, lint ✅, tests 50/50 ✅.

### P2-4 — Fixed and verified (`fix/review-p2-issues`)

**Root cause:** When no appid was configured anywhere (`userOptions.appid` → `manifest['mp-weixin'].appid` → `manifest.appid`), the H5 plugin fell back to `macle_h5_${Date.now()}`. Every build therefore produced a different `project.config.json`, so identical source trees yielded non-identical output — breaking reproducible builds, build caching, and artifact diffs.

**Fix:** Replaced the timestamp with `stableProjectHash(projectName)` — a 32-bit FNV-1a hash rendered as 8 hex chars. The id now depends only on the resolved project name, which is itself derived from `userOptions.projectName` → `manifest.name` → directory basename.

**Verification:**
- New integration test builds the H5 bundle twice with the same project name and asserts both appids are equal and match `/^macle_h5_[0-9a-f]{8}$/`.
- Manually confirmed two runs both yield `macle_h5_2c503684`.
- Gates: build ✅, typecheck ✅, lint ✅, tests 49/49 ✅.

### P2-7 — Fixed and verified (`fix/review-p2-issues`)

**Root cause:** `scripts/extract-rules.ts` degraded silently in four ways, and one of them was actively destructive:

1. If `vm.runInContext` threw, the script continued with an empty sandbox and still printed `Success!`.
2. Declarations whose initializer was not a static literal were dropped without a trace.
3. Values carrying a documentation URL that matched no category were discarded silently.
4. **`npm run extract-rules` deleted 20 hand-maintained Macle API rules** (`getAuthCode`, `getOpenUserInfo`, `startPay`, …) plus 6 hand-corrected `status` values, because they existed only in the generated file. Anyone following the documented regeneration workflow would have silently shipped a rules file missing every Macle-only API.

**Fix:**
- Added `src/core/rules/rule-supplements.ts` holding the hand-maintained data in one declared place: `SUPPLEMENTAL_APIS` (the 20 Macle-only APIs) and `RULE_STATUS_OVERRIDES` (per-table status corrections — `reportPerformance`, `NodesRef`, `cover-image`, `cover-view`, `camera`, `map`).
- The generator now emits `apisGenerated`/`componentsGenerated`/… (no longer exported directly) plus a merge block that spreads `SUPPLEMENTAL_APIS` into `apis` and applies the status overrides. Regeneration is therefore **lossless and idempotent**.
- The extractor is now fail-loud: it exits non-zero when sandbox evaluation throws (with a stack trace), when a documentation-bearing declaration does not survive evaluation, when a WeChat-documented value matches no rule category, or when zero rules are produced (refusing to overwrite `rules.ts`). Guaranteed-out-of-scope WXML structural entries (`block`, `include`, `template`) are reported as `[Info]` rather than silently ignored, and every run ends with a per-category rule count.
- Split the script into `extract-rules.ts` (orchestration), `extract-rules-ast.ts` (AST predicates), and `extract-rules-collect.ts` (sandbox classification + rename maps) to stay within the 250-line and cognitive-complexity limits.

**Verification:**
- Proved equivalence: the merged tables are **byte-for-byte semantically identical** to the previously committed `rules.ts` for `apis` (414), `components` (40), `globalconfig` (16), `pageconfig` (14), and all three rename/manager maps.
- Ran the extractor twice; output is stable (`sha1` unchanged) and `git diff` is empty after the first regeneration.
- New `tests/unit/extract-rules.test.cjs` (5 cases) runs the extractor against a scratch copy of the repo (never touching the real rules file) and asserts: supplements and overrides are applied, regeneration is idempotent, the generated module keeps the merge import, supplements are not baked into the generated table, empty input exits non-zero leaving `rules.ts` untouched, and WXML skips are reported as informational.
- Gates: build ✅, typecheck ✅, lint ✅, tests 62/62 ✅.

### P2-5 — Fixed and verified (`fix/review-p2-issues`)

**Root cause:** `vite-config-injector.ts` rewrote the user's `vite.config.*` with `fs.writeFileSync(configPath, updated)` — a non-atomic in-place write with no backup. Two failure modes: a crash/disk-full mid-write left a half-written config, and there was no way to undo the regex-based injection.

**Fix:**
- `atomicWriteFileSync()` — writes to a sibling `.<name>.<pid>.<ts>.tmp` then `renameSync`s over the target, so a partial write can never clobber the original. Temp file is removed on failure.
- `backupConfigFile()` — copies the pristine config to `<config>.macle-backup` **once**, before the first modification. A later run never overwrites the pristine copy with an already-injected version.
- `restoreConfigFromBackup()` / `restoreProjectViteConfig()` — restore from that backup atomically.
- New command **`Macle: Restore Vite Config from Backup`** (`macle.restoreViteConfig`) so the undo is reachable from the palette, not just programmatically.

**Verification:**
- New tests in `tests/unit/project-and-vite.test.cjs`: atomic write leaves only the target file (no `.tmp` leak); backup snapshots once and survives a second `backupConfigFile` call; `restoreConfigFromBackup` reverts injected text and is a no-op with no backup.
- Gates: build ✅, typecheck ✅, typecheck:vscode ✅, build:vscode ✅, lint ✅, tests 57/57 ✅.

### P2-6 — Fixed and verified (`fix/review-p2-issues`)

**Root cause:** `processBundle` iterated `Object.entries(bundle)` while each transformer deleted the old key and inserted a renamed one — mutating the map mid-iteration. Separately, every transformer coerced asset sources with `String(item.source)`; when Rollup/Vite emitted a `Buffer`/`Uint8Array` (which they genuinely do for binary assets) that produced comma-joined bytes (`"46,47,97,…"`) instead of the real text, silently corrupting the emitted file.

**Fix:**
- Materialize `Object.keys(bundle)` before the loop so a rename cannot cause a transformed asset to be visited twice (or be skipped).
- Added `sourceToString()`: `string` passes through, `Uint8Array`/`Buffer` decode as UTF-8, everything else falls back to `String()`.
- Replaced all `String(item.source)` coercions in the default transformers with `sourceToString()`.
- Narrowed `BundleItem.source` to `string | Uint8Array`.

**Verification:**
- New tests in `tests/unit/asset-pipeline.test.cjs`: a `Uint8Array` `.wxs` source round-trips to correct text and is explicitly asserted *not* to match `^\d+(,\d+)+$`; a renamed `.wxss` → `.mass` leaves exactly one key.
- Gates: build ✅, typecheck ✅, lint ✅, tests 48/48 ✅.

First commit in the P2 pass — see `git log` on `fix/review-p2-issues`.

---

### P2-8 — Fixed and verified (`fix/review-p2-issues`)

**Root cause:** Several core modules shipped with zero direct unit tests, so regressions in them (bad fallbacks, wrong status classification, member-expression target matching) would only surface in a user's project. The modules named in `docs/CODE_REVIEW.md`: `report-formatter`, `babel-utils`, `wx-rename` (via `findAssignedTargetName`), the `sanitize-options` and `system` adapters, `h5-assets`, and `component-docs`.

**Fix:**
- New `tests/unit/core-modules.test.cjs` (13 cases) covers every one of the named modules:
  - `report-formatter` — `getRuleDoc` URL preference, `buildReportSummary` status → support classification (1/2/3 plus 0 and 7), `buildReportPayload` table info + entry-dir basename fallback, `formatConsoleReportSummary` line formatting.
  - `babel-utils` — the four type guards, `parseExpression` (valid parses, invalid **throws** — it intentionally has no try/catch so a bad snippet fails the build loudly), and `findAssignedTargetName`, whose real contract is: passed the body of a `for (var k in wx)` loop it walks down to an `AssignmentExpression` whose left side is a member expression **on a plain `Identifier`** and returns that identifier's name (`mx[k] = wx[k]` → `mx`). `this.options = opts` is deliberately *not* matched because `this` is a `ThisExpression`, not an `Identifier`.
  - `sanitize-options` — the emitted snippet Babel-parses and, executed against a fake `ma`, deletes exactly the listed keys.
  - `system` — both adapter snippets parse and the sync adapter returns Macle's value over the fallback.
  - `h5-assets` — `readJsonSafe` (valid/missing/invalid), `findJssdkFile` (explicit path wins, cwd-independent discovery is driven by the entry dir), `injectHeadScripts` (three insertion strategies), `buildH5ConfigPayloads` (style fallbacks + `capsuleTheme` default).
  - `component-docs` — documented and MAUI components resolve to real doc URLs; an unknown component falls back to the component index rather than a broken URL.

**Verification:**
- Fixed three wrong assumptions the first draft of the test made about real behavior (bare identifier / `this` member target / a non-existent component URL), each corrected against the actual contract in the source.
- Gates: build ✅, typecheck ✅, lint ✅, tests 78/78 ✅.

---

## P3 — Hygiene (docs completed, code pending)

| # | Item | Location | Status |
|---|------|----------|--------|
| P3-1 | AGENTS.md drift (no test script, hbuilderx-plugin, src/rules.ts) | `AGENTS.md` | ✅ Fixed (commit `bb59be5`) |
| P3-2 | New architecture/standards/review docs | `docs/ARCHITECTURE.md`, `docs/STANDARDS.md`, `docs/CODE_REVIEW.md` | ✅ Created (commit `bb59be5`) |
| P3-3 | This fix plan document | `docs/FIX_PLAN.md` | ✅ Created (this document) |
| P3-4 | README package name mismatch (`@macle/uni-mp` vs `@macle-community/uni-mp`) | `README.md` | Not started |
| P3-5 | Root `index.js` (1,847 lines) dead legacy | root `index.js` | Not started |
| P3-6 | Frozen `'templete'` typo in public report schema | `reporter.ts:65` | Not started |
| P3-7 | Version drift (root `1.0.1-beta.1` vs vscode `1.0.4-beta.3`) | `package.json`, `vscode/package.json` | Not started |
| P3-8 | Vendored `dist/fs-extra`, `dist/open` undocumented | `package.json` deps | Not started |

---

## Changes made on `fix/review-p0-issues`

**Commit `ccf12b2` — "fix: resolve P0 review findings (watch crash, Windows spawn, fresh install, release hygiene)"**

```
.github/workflows/release.yml | 13 ++++++++++---
package.json                  |  2 +-
src/apps/cli/runner.ts        |  9 ---------
src/index.ts                  |  39 ++++++++++++++++++++++-----------------
tests/e2e/cli.test.cjs        |  11 ++++++-----
5 files changed, 39 insertions(+), 35 deletions(-)
```

**Commit `bb59be5` — "docs: add CODE_REVIEW, ARCHITECTURE, STANDARDS; fix AGENTS.md drift"**

```
AGENTS.md        | 45 deletions
docs/ARCHITECTURE.md  | new (~200 lines)
docs/CODE_REVIEW.md   | new (~250 lines)
docs/STANDARDS.md     | new (~300 lines)
6 files changed, 532 insertions(+), 45 deletions(-)
```

---

## How to continue (P1+)

1. Create a new branch from `fix/review-p0-issues`: `git checkout -b fix/review-p1-issues`
2. Pick the highest-risk P1 first — **P1-1 (template scanner)** has the most regression potential; add fuzz tests before changing logic.
3. After each fix: run `npm run typecheck`, `npm run lint`, `npm test`; update this document with status.
4. Push when ready: `git push origin <branch>` (requires GitHub credentials; the remote is HTTPS).
