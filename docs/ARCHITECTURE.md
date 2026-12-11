# Architecture — `@macle-community/uni-mp`

**Audience:** engineers and AI coding agents who need to understand how the pieces fit before changing code  
**Status:** current as of repo root; verified against `src/` (24 TS files), `vscode/` (54 TS files), tests, and CI  
**Companion docs:** `docs/CODE_REVIEW.md`, `docs/STANDARDS.md`, `AGENTS.md`

---

## 1. Purpose (one paragraph)

`@macle-community/uni-mp` compiles **uni-app (Vue 3 / Vite)** projects directly into **Macle Mini Program** format (`.maml`, `.mass`, `.sjs`, `ma.*`) with automatic compatibility reporting. It ships as:

1. a **Vite plugin** (`src/index.ts`) invoked by uni-app's build,
2. a **CLI wrapper** (`bin/uni-macle`, `bin/uni-macle-h5`) that sets `UNI_CUSTOM_PLATFORM` and delegates to the local `uni` CLI,
3. a **VS Code extension** (`vscode/`) for compile/preview, diagnostics, and project configuration,
4. a **rules compiler** (`scripts/extract-rules.ts`) that derives compatibility rules from a legacy bundled `index.js`.

---

## 2. Module map (layered)

```
consumers
├── bin/uni-macle(.js)            CLI entry → src/apps/cli/runner
├── vscode/                        VS Code extension (own build, own deps)
│   └── vscode/src/apps/vscode/*   activation, commands, composition root
│   └── vscode/src/platform-adapters/*  fs, process, simulator ports/adapters
└── vite config                    loads @macle-community/uni-mp as a Vite plugin

core (shared by plugin + CLI + extension via lib/)
├── src/index.ts                   plugin wiring, env resolution, H5 dispatch
├── src/apps/cli/runner.ts         spawns `uni` CLI with target env vars
├── src/core/plugin/asset-pipeline.ts  Vite bundle transformer orchestrator
├── src/core/transformers/*        script / style / template / adapter / patch transforms
├── src/core/transformers/adapters/*   WeChat→Macle API normalization (auth, system, etc.)
├── src/core/reporter/*            compatibility report builder + HTML writer
├── src/core/rules/*               compatibility rule catalog (generated from index.js)
├── src/core/h5/*                  H5 converter mode (bridge, assets, plugin entry)
└── src/core/domain/*              shared type interfaces (Rule, RuleSet, TransformRecord,
                                 canonical single sources of truth: Macle dynamic event
                                 names, output-dir resolution, auth normalizers)
```

**Key invariant:** the compiler core (`src/`) is **build-time only** — it transforms Vite bundle assets. It never spawns processes, never touches the network, and never mutates `process.env` except for the single outDir override in `resolveMacleOutDir`. Runtime behavior (spawning `uni`, launching simulators, downloading toolkits) lives exclusively in `runner.ts`, `vscode/src/platform-adapters/process/*`, and `vscode/src/platform-adapters/simulator/*`.

---

## 3. Data flow

### 3.1 uni-app → Macle Mini Program (default path)

```
user project (uni-app)
      │
      ▼  vite build (uni plugin + @macle-community/uni-mp as post plugin)
Vite bundle (chunks + assets in memory)
      │
      ▼  generateBundle hook → AssetPipeline.processBundle()
┌─────────────────────────────────────────────┐
│  transformers (one per asset type)          │
│  • .wxml  → .maml   (template.ts)           │
│  • .wxss  → .mass   (style.ts, rem→rpx)     │
│  • .wxs   → .sjs    (wx-rename.ts)          │
│  • .js    → Macle JS (script.ts + adapters)│
│  • project.config.json es5/es6 normalization│
│  • other .json subPackages→subPackages      │
└─────────────────────────────────────────────┘
      │
      ▼  reporter records per-file compatibility status
Vite writes bundle to resolved outDir (dist/dev/mp-macle or dist/build/mp-macle)
      │
      ▼  closeBundle: moveLeakedWeixinFiles() + reporter.writeReport()
Output: .maml / .mass / .sjs / ma.* + macle-report/
```

### 3.2 H5 converter mode

Triggered when `UNI_CUSTOM_PLATFORM=h5-macle`, `UNI_PLATFORM=h5`, or `userOptions.h5?.forceH5Macle`.

```
uniMacleH5Plugin (src/core/h5/index.ts)
  ├─ sets vite base: './'
  ├─ emits project.config.json, app-config.json, .macle.config.json
  ├─ copies js-sdk.min.js when available
  └─ injects src/lib/macle-h5-bridge.js into index.html
         └─ bridges uni.* native calls → Macle H5 JSSDK
```

### 3.3 CLI wrapper

```
bin/uni-macle.js → require('../lib/apps/cli/runner').runUniCli(MACLE_MP_TARGET)
runner.ts builds spawn args: ['-p', 'mp-weixin'] (dev) or ['build','-p','mp-weixin'] (build)
              sets UNI_PLATFORM, UNI_CUSTOM_PLATFORM, UNI_OUTPUT_DIR, NODE_ENV
Windows: spawns cmd.exe /d /c <binaryPath> ...   ← P0-2 (quoting bug)
```

### 3.4 VS Code extension

```
activate(context) ──► createExtensionContainer(context, statusBar)
        │
        ├─ registerLanguageFeatures  (diagnostics, completions, code actions)
        ├─ registerMacleCommands     (compile, preview, build, watch)
        ├─ registerWorkspaceWatchers (file watchers → compilePureMacle)
        └─ scheduleWelcomeAutoShow

Build coordinator → framework build strategies (pure-macle, taro-react, uni-vue)
          → node process runner (spawns uni CLI / simulator)
          → simulator host (process lifecycle, CDP reloader)
          → watcher host (file watch → compile)
```

`composition.ts` is the **composition root** — all adapters (logger, notifier, process runner, simulator host) are instantiated here and injected through `ExtensionContainer`. Nothing is global.

---

## 4. Layering rules (enforced by convention; add eslint rules if the team grows)

| Layer | May import | May NOT import | Responsibility |
|---|---|---|---|
| `bin/` | `src/apps/cli/runner` | everything else | Process entry only; no logic |
| `src/index.ts` (plugin) | `core/*` | `bin/`, `vscode/` | Vite hook wiring; env/outDir resolution |
| `src/apps/cli/runner.ts` | none (node stdlib) | `core/*` | Spawn `uni` CLI; env vars |
| `core/plugin/asset-pipeline.ts` | `core/transformers/*`, `core/reporter/*` | `vscode/`, `bin/` | Orchestrate bundle transforms |
| `core/transformers/*` | `core/domain/*`, `core/rules/*` | `vscode/`, `bin/`, `reporter` (except via context) | Pure-ish asset transformation |
| `core/transformers/adapters/*` | `core/domain/*` | other adapters, `vscode/`, `bin/` | API name/param normalization |
| `core/reporter/*` | `core/domain/*`, `core/rules/*` | `vscode/`, `bin/` | Build compatibility report (HTML + console) |
| `core/rules/*` | `core/domain/*` | everything else | Rule data (generated; do not hand-edit) |
| `core/h5/*` | `core/*` | `vscode/`, `bin/` | H5 converter mode |
| `vscode/src/*` | compiled `lib/` core (via bundled `.cjs`) | `src/` directly | Editor UI, process mgmt, fs writes into user projects |

**Never:** `core/` importing `vscode/` or `bin/`. **Never:** transformers importing the reporter directly — it arrives via `AssetTransformContext`.

---

## 5. Concurrency & state model

- **Compiler core (`src/`):** stateless per build. `AssetPipeline` instances are created fresh per plugin instance; `MacleReporter.reset()` is called in `buildStart`. No module-level mutable caches.
- **Plugin entry (`src/index.ts`):** holds `entryDir`, `resolvedOutDir`, `reporter`, `pipeline` in closure state — **not** module globals. The one exception: `resolveMacleOutDir` mutates `process.env.UNI_OUTPUT_DIR` (P1-3; stop doing this).
- **VS Code extension:** `activeContainer` holds live disposables, watchers, simulator process, build coordinator. `deactivate()` disposes all via `context.subscriptions` + `activeContainer?.dispose()`. No orphaned processes by design — but `simulatorProcess` is tracked in a module closure, not in `context.subscriptions` (review if adding more long-lived handles).
- **Downloads (`http-downloader.ts`):** resumable, cancellable via `vscode.CancellationToken`, bounded retries (10) with exponential backoff. Cancellation destroys the request and output stream — no leaked fds.

---

## 6. Where the P0/P1 findings live (cross-reference to CODE_REVIEW.md)

| Finding | File:lines | Layer |
|---|---|---|
| P0-1 watch EEXIST | `src/index.ts:50–63` | plugin entry |
| P0-2 Windows cmd.exe quoting | `src/apps/cli/runner.ts:51–57` | CLI |
| P0-3 fresh-install failure | `package.json:28`, `vscode/package.json` | build config |
| P0-4 silent publish skip / no provenance | `.github/workflows/release.yml:41–43` | CI/CD |
| P1-1 WXML scanner | `src/core/transformers/template.ts:18–40` | transformer |
| P1-2 report injection / closeBundle | `src/core/reporter/reporter.ts:268–278` | reporter |
| P1-3 env mutation | `src/index.ts:37, 73–89`; `src/core/h5/h5-assets.ts:34` | plugin entry |
| P1-4 strict directive | `src/core/transformers/runtime-patches.ts:1` | transformer |
| P1-5 single-config CI | `.github/workflows/ci.yml:10,14` | CI/CD |
| P1-6 test drift / 72s e2e | `tests/unit/*:14–39` | tests |

---

## 7. Evolution guardrails

1. **Do not hand-edit `src/core/rules/rules.ts`.** It is generated by `scripts/extract-rules.ts` from root `index.js`. Refresh only via `npm run extract-rules`, then review the diff.
   - Macle-only rules (no WeChat doc page) go in `src/core/rules/rule-supplements.ts`; the generated file imports and merges `SUPPLEMENTAL_APIS` and re-applies `RULE_STATUS_OVERRIDES`, so regeneration never deletes hand-maintained data.
   - Extraction is fail-loud: sandbox errors, rules lost during vm evaluation, WeChat-documented values that match no category, and zero-rule output all exit non-zero. Only the known out-of-scope WXML reference pages are reported as informational skips.
2. **Do not add runtime string-literal JS patches** in `runtime-patches.ts` / `adapters/*.ts` without a corresponding unit test that parses the string (e.g. `babel.parseSync` or `new Function`). ~350 lines of runtime JS currently ship unvalidated.
3. **Never let `core/` depend on `vscode/` or `bin/`.** If a feature needs editor behavior, it belongs in `vscode/` calling into compiled `lib/`, never the reverse.
4. **Tests must not depend on shell glob expansion** (`tests/*.test.cjs` breaks on Windows CI). Use `node --test tests/` or an explicit file list.
5. **Any change to `package.json` `files`, `main`, `bin`, or `vscode/package.json` `main`/`files` requires re-running `npm pack --dry-run`** for both packages.
