# Codebase Map — uni-mp-macle

> Orientation for engineers and AI agents. Read before touching code.
> Companion docs: [REFACTOR-PLAN.md](./REFACTOR-PLAN.md) (scope/contracts), [CONVENTIONS.md](./CONVENTIONS.md) (standard), [TASKS.md](./TASKS.md) (task list).

## What this repository produces

`@macle-community/uni-mp` — a Vite plugin (+ CLI wrappers) that converts a **uni-app Vue 3 build
targeted at WeChat (`mp-weixin`)** into a **Macle Mini Program** bundle, plus tooling that runs and
inspects it:

```
uni-app source
     |  vite build (UNI_PLATFORM=mp-weixin, UNI_CUSTOM_PLATFORM=mp-macle)
     v
WeChat bundle  .wxml .wxss .wxs .js .json
     |  @macle/uni-mp  generateBundle (post)
     |    .wxml -> .maml   wx: directives -> ma:, <wxs> -> <sjs>, dynamic event dispatchers
     |    .wxss -> .mass   @import/url() .wxss->.mass, rem->rpx, app.mass page-height fix
     |    .wxs  -> .sjs    + in-source .wxs references
     |    .js              wx.* -> ma.* rename, Component()/Page() runtime wrapper,
     |                     per-call-site adapter injection, selector-query patch
     |    .json            subpackages -> subPackages, project.config.json es5/es6
     |    macle-report/    compatibility report (data.js for the vendor HTML viewer)
     v
Macle bundle  ->  macle-compiler  ->  simulator / device
```

The plugin is `enforce: 'post'` and operates on the final Vite/Rollup bundle in `generateBundle`,
then finishes in `closeBundle` (leaked-file migration + report write). The compatibility knowledge
(the rules table) is **generated** from the legacy converter and must never be hand-edited.

## Repository layout (four TypeScript projects + assets)

| Path | Project (`tsconfig`) | Emits to | Role |
| --- | --- | --- | --- |
| `src/` | `tsconfig.json` | `lib/` | **Core**: Vite plugin, transformers, reporter, rules, H5 converter. Published npm package. |
| `scripts/` | `tsconfig.scripts.json` | `scripts/lib/` | `extract-rules.ts` (rules generator) + esbuild/vscode packaging helpers (`*.mjs`). |
| `hbuilderx-plugin/` | own `tsconfig.json` | `hbuilderx-plugin/lib/` | HBuilderX extension: configure project, run dev/prod build, open report. |
| `vscode-macle-uni-mp/` | own `tsconfig.json` (noEmit) + esbuild bundle | `vscode-macle-uni-mp/lib/` | "Telebirr miniapp dev kit" VS Code extension (~5.9k LOC). |
| `bin/` | plain JS | — | CLI wrappers `uni-macle`, `uni-macle-h5` (spawn `uni` with Macle env). |
| `tests/` | `node --test` (`.cjs`, run against `lib/`) | — | 14 tests + (T2) golden fixtures. |
| `index.js` (root, 16,593 lines) | — | — | **Legacy compiled converter.** Not imported at runtime; sole input of `extract-rules.ts`. Treat as vendored data. |
| `skill/`, `.github/agents`, `.github/skills` | — | — | Agent guidance assets. |

## Core module map (`src/`)

| Module | Responsibility | Notes / invariants |
| --- | --- | --- |
| `src/index.ts` | Plugin factory `uniMaclePlugin(options)`; dispatches H5 vs MP; `config`, `configResolved`, `buildStart`, `generateBundle`, `closeBundle` hooks; `export =` + `.h5` static | T5 splits this into `src/plugin/`. Public shape frozen. |
| `src/plugin/` (new) | `out-dir` (pure `resolveMacleOutDir`), `project-config` (`transformProjectConfig`), `assets` (`moveLeakedWeixinFiles`, `renameBundleAsset`), `mp-plugin` (hook wiring) | Pure moves; no behaviour change. |
| `src/transformers/template.ts` | `transformWxmlToMaml(code)` — single-pass scanner: comments/mustache passthrough, tag rewrite `wx:*`→`ma:*`, `wx-*`→`ma-*`, `<wxs>`→`<sjs>`, `.wxml`→`.maml`, `.wxs`→`.sjs` refs, dynamic-event rewrite (`bindtap="{{expr}}"` → `__macle_ev_*` + `data-macle-ev-*`) | Known defects deferred (attribute values, `capture-bind:`). Scanner output must stay byte-identical in phase 1. |
| `src/transformers/style.ts` | `transformWxssToMass(code, {rem2rpx})`, `injectAppMassFixes(code)` (prepend `page{height:100%}` to app.mass when missing) | rem conversion default 32rpx/rem. |
| `src/transformers/script.ts` | Babel plugin: rename free `wx` identifiers → `ma`; rename local `ma` bindings (anti-shadow); manager-instance tracking (`CONTEXT_MANAGERS`); per-call-site API rename (`API_RENAME_MAP`), param rename, adapter injection; `Component()` runtime wrapper; selector-query patch prepended when referenced | T6 splits: `runtime-patches.ts` (string constants, verbatim), `wx-rename.ts`, `component-wrap.ts`, `adapter-inject.ts`. On Babel failure: warn + return source unchanged (never throw). |
| `src/transformers/adapters/` | Runtime adapter IIFE *sources* (strings): `auth`, `system`, `polyfills`, `sanitize-options` factory, registry `index.ts` (`getWxApiAdapterSource`) | These strings are emitted inline at call sites today; phase 2 replaces with a real runtime module. Content frozen in phase 1. |
| `src/rules.ts` | **Generated** compat rules: `apis`, `components`, `globalconfig`, `pageconfig`, `API_RENAME_MAP`, `PARAM_RENAME_MAP`, `CONTEXT_MANAGERS` | Semantics: rule `status` 0=supported, 1=partial/differs, 2=unsupported; API `body.type===1` ⇒ rename to `body.value`; param `type` 0=unsupported, 1=rename (`msg`), 4=default-diff, 7=ignore. Regenerate only via `npm run extract-rules`. |
| `src/reporter.ts` | `MacleReporter`: `recordTemplate/Script/Json/Style` collectors, `writeReport` (copies vendor viewer template from `@macle/convertor/dist/view`, writes `js/data.js`, opens browser) | Report contract frozen (see REFACTOR-PLAN §3.3). `UNI_RUNTIME_APIS` skip-list for uni-app runtime helpers. |
| `src/component-docs.ts` | Doc-URL maps for documented + MAUI components; exported name lists used by the VS Code extension | MAUI = custom-component UI library registered via `usingComponents`. |
| `src/h5/index.ts` | `uniMacleH5Plugin`: H5 harness emission (`project.config.json`, `app-config.json` `type:"legacy"`, `.macle.config.json`, JSSDK + bridge injection into `index.html`) | Output contract documented in Macle OpenDoc (H5 guide). Determinism defects deferred. |
| `src/h5/bridge.ts` | `MACLE_H5_BRIDGE_SCRIPT` string — bridges `uni.*` → Macle JSSDK (`ma.getAuthCode`, promisify wrapper, direct async APIs) | Frozen string; content = behaviour. |
| `src/types.ts`, `src/vendor.d.ts` | Rule/record types; ambient decls for the vendored `@macle/fs-extra` / `@macle/open` (shipped in `dist/`, not on npm) | |

## VS Code extension map (`vscode-macle-uni-mp/src/`)

| Module | Responsibility |
| --- | --- |
| `extension.ts` | **God module (2,988 lines)** — activation, commands, toolkit download/extract (3 extractor strategies + archive signature sniffing), simulator discovery/launch per OS + CDP reload + desktop env fix, build runners (uni/taro/pure), watchers, status bar. T8 splits it. |
| `project.ts` | Project scaffolding, framework detection (`taro-react`/`uni-vue`/`pure-macle`), Vite-config plugin injection, launch.json/tasks.json generation. |
| `compiler-cli.ts` | Toolkit config load/cache, `resolveMacleCompiler`, `getMacleTargetPaths` (`~/.macle/target/...`). |
| `diagnostics.ts` | Babel-based live warnings (`unsupported-api`, `partial-api-field`, `unsupported-component`) + quick fixes; imports core `../../src/rules`. |
| `completions.ts` | Vue-template component/attribute IntelliSense; imports `../../src/component-docs`. |
| `maui-library.ts` | Plan + install of the MAUI dist into a project (path-traversal-safe copy, `usingComponents` registration). |
| `report.ts` | Webview compatibility report (parses `data.js`, source-map jumps). |
| `welcome.ts`, `activity.ts`, `decorations.ts`, `uni-cli.ts` | Welcome flow, tree view, `#ifdef MP-MACLE` decorations, uni CLI resolution. |

Packaging: `scripts/build-vscode.mjs` esbuild-bundles `extension.ts` → `lib/extension.js` and
`src/index.ts` → `lib/macle-uni-mp.cjs` (the compiler bundle injected into user projects; the
extension byte-compares it to auto-refresh caches — **keep bundling inputs stable**).

## Data-flow invariants worth knowing

1. **Rules pipeline:** `legacy index.js` → `scripts/extract-rules.ts` (Babel parse → static
   declarations → `vm` sandbox eval → classify by doc URL: `/dev/api/` → apis,
   `/dev/component/` → components, `configuration/app.html` → globalconfig,
   `configuration/page.html` → pageconfig) → `src/rules.ts`. Two consumers interpret the same
   table independently today: the reporter (build report) and `diagnostics.ts` (editor) — they
   must not diverge; phase 3 unifies the interpreter.
2. **Status codes appear twice with different meanings:** rule `status` 0/1/2 (compat) vs report
   record `status` 1/2/3 (fully/partially/unsupported). Never mix them; T7 names both.
3. **The H5 plugin activates** on `UNI_CUSTOM_PLATFORM=h5-macle`, `UNI_PLATFORM=h5`, or
   `options.h5.forceH5Macle`; the MP plugin on `UNI_CUSTOM_PLATFORM=mp-macle` or
   `forceMacleOutDir`. (Activation rules themselves are frozen in phase 1 — see deferred table.)
4. **`closeBundle` moves leaked files** from a sibling `mp-weixin` output dir into `mp-macle`
   (`moveLeakedWeixinFiles`) — order-sensitive, runs after all `generateBundle` rewrites.
5. **Babel failure policy:** script transform failures log `[uni-mp-macle] Babel skip on <file>`
   and pass the source through unchanged — a file that fails must still ship.

## Macle platform contract (verified against OpenDoc, `opendoc/`)

- 199 DSL APIs, all `ma.*` (Alipay-flavored names: `ma.getAuthCode`, `ma.getOpenUserInfo`,
  `ma.tradePay`); **no wx aliasing layer exists on the platform** — the compiler is the only
  compat layer.
- Templates: `ma:if/elif/else`, `ma:for`, `ma:key`; events `bind`/`catch` only;
  `bindtap="{{handler}}"` (dynamic handler) is documented; `capture-*`/`mut-bind` are **not**
  documented.
- SJS is a JS subset: no `window`/`document`, no `eval`, no `new Function` (except
  `new Function('return this')`), no `Proxy` polyfill — runtime patches must stay conservative ES5.
- Auth: `ma.getAuthCode` requires non-empty `scopes` (e.g. `AUTH_BASE`), returns `authCode`.
- H5 harness files (`app-config.json` `type:"legacy"`, `.macle.config.json`, JSSDK in `<head>`)
  match what `src/h5/` emits.
