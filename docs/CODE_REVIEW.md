# Code Review Report — `uni-mp-macle`

**Audience:** engineering team, AI coding agents, maintainers  
**Author:** senior software architect / tech lead  
**Status:** findings verified against the codebase; gates run locally — `npm run typecheck` ✅, `npm run lint` ✅, `npm test` 35/35 ✅ (~84s, one ~72s spawn test), `npm install` on fresh checkout ❌

---

## Executive summary

This is a **B-grade codebase with A-grade bones**. Strict TypeScript (`strict` + `noUncheckedIndexedAccess`), ESLint + SonarJS with `--max-warnings=0`, a real three-tier test suite (unit/integration/e2e), dependency injection in the VS Code extension, and proper disposables — most repositories at this stage have none of it.

What's missing is release-grade robustness in the compiler core (a hand-rolled WXML scanner that corrupts on `>` in expressions, watch-mode crash on second rebuild, Windows spawn fragility), release-hygiene gaps in CI/CD (silent npm-publish skip, no provenance, single OS/Node matrix), and serious documentation drift (AGENTS.md documents a folder that does not exist and claims there is no test script — there is).

None of the P0 findings are hard fixes; all are high-value relative to the risk they carry.

---

## Verified quality gates (run locally)

| Gate | Result | Notes |
|---|---|---|
| `npm install` on fresh checkout | ❌ fails | `prepare: npm run build` compiles `vscode/` which needs `extract-zip` / `libarchive-wasm` from `vscode/package.json`, not installed at root |
| `npm run typecheck` | ✅ pass | `tsc -p tsconfig.json` && `tsconfig.scripts.json` && `vscode/tsconfig.json` |
| `npm run lint` | ✅ pass | `eslint . --max-warnings=0` |
| `npm test` | ✅ pass | 35 cases across unit/integration/e2e |

---

## P0 — fix before next release

### P0-1. Watch mode crashes on the second rebuild — `src/index.ts:50–63`

`moveLeakedWeixinFiles` copies static assets with `overwrite: false`. On any rebuild where `dist/` persists (the normal Vite watch case), `app.json`, `pages/*`, etc. already exist → `EEXIST` thrown inside `closeBundle` → every subsequent build fails.

Related issues in the same function:
- `existsSync → copySync → removeSync` TOCTOU race; concurrent/repeated builds race.
- `fs.rmdirSync` is deprecated (Node 18+).
- `copySync(leakedStaticDir, targetStaticDir, { overwrite: true })` — inconsistent flag use.

**Fix:** single directory-level move with `overwrite: true`, atomic-ish (copy then delete with retries), no per-file `overwrite: false`.

### P0-2. Windows CLI breaks on paths with spaces — `src/apps/cli/runner.ts:51–57`

Windows invocation spawns `cmd.exe /d /c <binaryPath> ...` with `binaryPath` **unquoted**. Any project under `C:\Users\John Smith\` fails; arguments containing `&`/`^` would be re-parsed by cmd.exe (command-injection surface once any arg becomes dynamic).

Non-Windows path (`spawn(binaryPath, uniArgs)`) is safe.

**Fix:** quote the binary path for cmd.exe, or spawn the underlying `uni` node entry directly and drop `cmd.exe` entirely (cleaner; removes one shell layer).

### P0-3. `npm install` fails on a fresh checkout — `package.json:28`

`prepare: npm run build` compiles `vscode/` (via `build:vscode`). `vscode/package.json` declares `extract-zip`, `libarchive-wasm`, etc. — but `npm ci` at root never installs `vscode/` dependencies, so `tsc -p vscode/tsconfig.json` errors `TS2307: Cannot find module 'extract-zip'` / `libarchive-wasm`. CI appears green only by accident of cached state.

**Fix:** root `prepare` must not build `vscode/` (or root install must run `(cd vscode && npm ci)` first). Do not gate `npm install` behind a cross-package build.

### P0-4. Release can "succeed" without publishing; no provenance — `.github/workflows/release.yml:41–43`

`if: ${{ secrets.NPM_TOKEN != '' }}` silently skips `npm publish` — a green GitHub release with zero npm artifact and no warning. Publish also lacks `--provenance`, the workflow lacks `id-token: write`, actions are pinned to tags (`@v4`) not SHAs, and tag-push → publish with no manual approval gate. For a package that **rewrites users' build output**, provenance and approval are non-negotiable.

**Fix:** require manual approval (`environment: pypi/npm` with reviewers), publish unconditionally after tag (fail-loud if token missing), add `id-token: write` + `--provenance`, pin actions by SHA.

---

## P1 — high priority

### P1-1. Hand-rolled WXML scanner corrupts valid templates — `src/core/transformers/template.ts:18–40`

- Tags split at first `>`: `<view attr="{{a > b}}">` truncates mid-attribute.
- Dynamic-event regex `\{\{([^}]+)\}\}` fails on `}` inside expressions.
- Unterminated `{{` swallows the rest of the file (`readUntilToken`, `indexOf(closeToken)` returns `-1` → consumes to EOF).
- Hand-rolled scanner has zero fuzz coverage.

The project already depends on `htmlparser2` (used by `reporter.ts`); reuse it or add fuzz tests immediately (20 lines of `attr="{{a > b}}"` would have caught this).

### P1-2. Report `data.js` injection + unguarded `closeBundle` — `src/core/reporter/reporter.ts:268–278`

`window.ideLan="${this.lan}"` interpolates a plugin option unescaped into a JS file served to the browser (JS injection vector from config). `JSON.stringify(payload)` is not guarded against `</script>` / U+2028 / U+2029 sequences. `writeReport` has no try/catch — an fs error rejects `closeBundle` and kills the build *after* artifacts were already emitted.

**Fix:** JSON-stringify `lan` too; sanitize payload (`JSON.stringify(…).replace(/\u2028|\u2029/g, '\\u2028'…)`); wrap `closeBundle` body in try/catch (report failure must not fail the build).

### P1-3. `process.env.UNI_OUTPUT_DIR` mutated as shared global state — `src/index.ts:37, 73–89`; `src/core/h5/h5-assets.ts:34`

Plugin init writes env, `config()` writes it again, and the regex `replace(/mp-weixin…$/, 'mp-macle')` is fragile against Vite-resolved absolute paths and Windows separators. Other plugins (and Vite internals) observe mutated env.

**Fix:** thread `outDir` through plugin state; touch `process.env` once, if at all.

### P1-4. `'use strict'` patch breaks on banner comments — `src/core/transformers/runtime-patches.ts:1`

`outCode.match(/^(['"]use strict['"];?\s*)/)` only matches byte 0. A banner comment (common in bundled vendor output) places the injected patch *before* the directive, silently de-stricting the whole file.

**Fix:** match the directive prologue after optional comments/whitespace, or prepend rather than splice.

### P1-5. CI is single-config — `.github/workflows/ci.yml:10,14`

One job: `ubuntu-latest`, Node 22. The codebase has explicit `win32` branches (`runner.ts:51`) and e2e assertions on `C:\\app` paths (`tests/e2e/cli.test.cjs:26–33`) that **never execute on Windows**. No Node 20/24 matrix, no `concurrency:` group, and tests expand via shell glob (`tests/*.test.cjs`, `package.json:20`) — breaks under cmd.exe the day Windows CI lands.

**Fix:** add `windows-latest` leg + Node matrix + `concurrency`; switch `node --test` to a quoted-safe invocation.

### P1-6. Test-harness drift and one 72s e2e test

Six copy-pasted `loadTsModule` harnesses with **divergent** vm sandboxes (one injects `Buffer`, another `process`, another timers — tests/unit/*:14–39). Silent drift when a module touches a missing global. The suite is dominated (~72s of 84s) by one real child-process spawn; polling loops use real timers (`output-watcher-and-simulator-env.test.cjs:78–88`, 200ms × 10 retries) — classic flake source under loaded CI runners.

**Fix:** one shared harness in `tests/helpers/`; mock or shrink the slow spawn test.

---

## P2 — should fix this quarter

| # | Issue | Location | Risk |
|---|---|---|---|
| P2-1 | ~350 lines of runtime JS as string literals; zero syntax validation until user build fails | `runtime-patches.ts`, `adapters/*.ts` | Syntax errors ship to users |
| P2-2 | Duplicated sources of truth: event-name sets, outDir resolution, auth normalization | `template.ts:1–16` vs `runtime-patches.ts:26`; `index.ts:30` vs `h5-assets.ts:28`; `adapters/auth.ts` vs `h5/bridge.ts` | Inconsistent behavior drift |
| P2-3 | Error swallowing misleads the report: invalid JSON recorded as `status: 1` (fully supported); Babel failure emits untransformed code with a warn | `asset-pipeline.ts:64`; `reporter.ts:208–210`; `script.ts:122–126` | Silent wrong data / silent broken output |
| P2-4 | Non-reproducible builds: `appid: macle_h5_${Date.now()}` | `h5/index.ts:36` | Same input → different output |
| P2-5 | `vite-config-injector.ts` edits user's vite config via regex with no backup / atomic write | `vscode/src/platform-adapters/fs/vite-config-injector.ts` | Clobbers user edits; no undo |
| P2-6 | `asset-pipeline.ts:109–117` iterates an `Object.entries` snapshot while `renameBundleAsset` mutates keys; `String(item.source)` on Buffer emits `"34,32,…"` | `asset-pipeline.ts` | Order-dependent bugs; asset corruption |
| P2-7 | `extract-rules.ts` evaluates legacy `index.js` in vm with Proxy stub for *any* `require` — rules silently degrade to empty, no error | `scripts/extract-rules.ts` | Rules vanish silently |
| P2-8 | Zero direct tests for `h5/bridge.ts`, `h5-assets.ts`, `report-formatter.ts`, all five `adapters/*`, `babel-utils.ts`, `wx-rename.ts`; ~42 of 54 vscode files untested | `tests/` | Headline feature (API normalization) untested |

---

## P3 — hygiene

- **Docs rot (fix today):** AGENTS.md claims "no test script" (false — package.json:20), documents nonexistent `hbuilderx-plugin/` (actual: `vscode/`), points at `src/rules.ts` (actual: `src/core/rules/rules.ts`), omits the `uni-macle-h5` binary. README title/install says `@macle/uni-mp` but package is `@macle-community/uni-mp`; contains stray "hhahs" junk text. **AGENTS.md is read by every agent and new hire — it is actively misleading.**
- Version drift: root `1.0.1-beta.1` vs vscode `1.0.4-beta.3` — no shared release script.
- Root `index.js` (1,847 lines) is dead legacy kept only as `extract-rules` input; not in `files`, not linted. Document as rules source or archive.
- Frozen typo in public report schema: `'templete'` (reporter.ts:65). Deprecate before 1.0.
- `dist/fs-extra`, `dist/open` vendored via `file:` deps — undocumented; add `docs/VENDORED_DEPS.md`.
- Dead field `openData` always `[]` (reporter.ts:118); exported-but-internal helpers should be module-private.

---

## Recommended sequence

| Sprint | Items |
|---|---|
| **Now (1 week)** | P0-1 watch EEXIST · P0-2 Windows quoting · P0-3 fresh install · P0-4 provenance + fail-loud publish · P3 docs rot |
| **Next (2–4 weeks)** | P1-1 template scanner (htmlparser2 + fuzz tests) · P1-2 report escaping/error boundary · P1-9 Windows CI leg · P1-10 shared test harness |
| **Quarter** | P2 runtime-patches as real files · adapters test coverage · dedupe (events/outDir/auth) · injector atomic writes |

**Bottom line:** the tooling discipline here (strict TS, lint gates, tiered tests, DI container in extension) is already better than most internal projects I review. The gaps are exactly what you'd expect from a solo-led codebase that grew fast — a fragile hand-rolled parser, Windows paths nobody tested, docs that lagged two refactors, and release automation missing its last mile. All are cheap relative to the risk they carry.
