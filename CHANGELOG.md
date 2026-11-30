# Changelog

## 1.0.1-beta.0 / VS Code Extension 1.0.4-beta.0 (2026-11-30)

Branch: `beta/1.0.4-beta.0`  
Packaged VSIX: `telebirr-miniapp-dev-kit-1.0.4-beta.0.vsix`

### Compiler & Runtime (`@macle/uni-mp`)
- **Component `observers` & `behaviors` Compatibility (`src/transformers/script.ts`):**
  - Bridged `opts.observers` entries onto Macle's per-property `opts.properties[propName].observer` (including uni-app `uP` prop updates), updating `this.properties[propName]` before invoking the observer and chaining with any existing `.observer`.
  - Added support for comma-separated multi-property observers (`'a, b'`), nested property path observers (`'obj.field'` → root `'obj'`), and wildcard `'**'` observers.
  - Added a `ready()` fallback so `opts.observers.uP` runs if `this.properties.uP` was already populated before `ready()`.
  - Filtered unsupported `wx://...` behavior strings (such as `wx://form-field`) from `opts.behaviors` while keeping declared properties intact.
- **Global `wx` & `Proxy` Compatibility (`src/transformers/script.ts`):**
  - Rewrote `globalThis.wx`, `window.wx`, and `self.wx` references to `.ma` using `hasBinding(name, true)` (`noGlobals: true`) so `globalThis` is not skipped as a local binding.
  - Guarded `for..in wx` prototype assignment with `typeof Proxy === "function" ? new Proxy(...) : ma`.
- **Template Transformer Safety (`src/transformers/template.ts`):**
  - Fixed the `next === index` guard in `transformWxmlToMaml` to advance `index` by 1 instead of looping.
- **ES6 Support & Bundle Cleanup (`src/index.ts`):**
  - Added optional `es5?: boolean` to `MaclePluginOptions`.
  - Updated `project.config.json` generation to default to `"es6": true` and `"es5": false` (preserving existing `setting.es6`/`setting.es5` values unless `userOptions.es5` is explicitly set) instead of forcing `es5: true` and deleting `es6`.
  - Rewrote `.wxs` references inside `.wxs` → `.sjs` asset sources to `.sjs`.
  - Updated `closeBundle` to move any remaining leaked files from `mp-weixin` into `mp-macle` and remove the empty `mp-weixin` directory.

### VS Code Extension (`vscode-macle-uni-mp`)
- **Automatic Cached Compiler Sync (`vscode-macle-uni-mp/src/project.ts`):**
  - Updated `ensureUniMaclePluginInjected` to compare `node_modules/.cache/macle-uni-mp.cjs` against the extension's bundled `macle-uni-mp.cjs` (by size and byte content) and refresh the cached file automatically when the extension is updated.
