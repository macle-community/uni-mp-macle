# Changelog

## Unreleased

### Compiler & Runtime (`@macle/uni-mp`)
- **Modular API Parameter & Response Normalization (`src/transformers/adapters/`, `src/transformers/script.ts`):**
  - `src/transformers/adapters/auth.ts`:
    - `wx.login` → `ma.getAuthCode`: defaults `scopes` to `["AUTH_BASE"]` when omitted/empty and normalizes both `res.code` and `res.authCode` in `success` callbacks and returned Promises.
    - `wx.getUserProfile` → `ma.getOpenUserInfo`: strips WeChat-only `lang` and `desc` options and ensures `res.userInfo` includes `{ nickName, avatarUrl, country }` defaults.
  - `src/transformers/adapters/system.ts`:
    - `wx.getSystemInfoSync` & `wx.getSystemInfo`: synthesizes missing `safeArea` (from `statusBarHeight`, `windowWidth`/`screenWidth`, `screenHeight`/`windowHeight`) and `platform` (from `system`) when absent.
  - `src/transformers/adapters/sanitize-options.ts` & `src/transformers/adapters/index.ts`:
    - Strips unsupported WeChat-only options for `request`, `navigateTo`, `showModal`, `compressImage`, and `getLocation`.
  - `src/transformers/adapters/polyfills.ts`:
    - Added pure-JS fallback polyfills (delegating to `ma.<api>` when present at runtime) for `base64ToArrayBuffer`, `arrayBufferToBase64`, `nextTick`, `canIUse`, `vibrateShort`, `vibrateLong`, and `reportAnalytics` (falling back to `ma.reportEvent`).
  - `src/rules.ts`:
    - Updated `cover-view`, `cover-image`, `map`, and `camera` from `status: 2` to `status: 0` to match Macle OpenDoc (`DSL_COMPONENT_LIST.md`).
    - Audited `apis` against `DSL_API_LIST.md`: updated `reportPerformance` and `NodesRef` to `status: 0`, and added Macle OpenDoc APIs (`createWebviewContext`, `getAuthCode`, `getOpenUserInfo`, `getStatusBarHeight`, `isOnline`, `setCustomEvent`, `removeCustomEvent`, `capsuleStyle`, `setCapsuleShow`, `setSwipeBack`, `reportLog`, `cancelAuthorize`, `deauthorize`, `cancelTimer`, `createTimer`, `gotoBrowser`, `startPay`, `submitReport`, `getsmallappinfo`, `backgroundFetchData`) with `status: 0`.
  - `src/transformers/style.ts` & `src/index.ts`:
    - Added `rem` → `rpx` conversion in `transformWxssToMass` (enabled by default at `32rpx` per `1rem`, configurable via `rem2rpx?: boolean | number`).
    - Added `injectAppMassFixes` to prepend `page { height: 100%; }` to `app.mass` during `generateBundle`.
  - `src/h5/` & `bin/uni-macle-h5.js`:
    - Added **Uni-App H5 → Macle H5** converter mode (`uniMaclePlugin.h5` / `npx uni-macle-h5` / `npx uni-macle-h5 build`, auto-activated when `UNI_CUSTOM_PLATFORM=h5-macle` or `UNI_PLATFORM=h5`).
    - Sets `base: './'`, emits `project.config.json`, `app-config.json`, and `.macle.config.json`, copies `js-sdk.min.js` when available, and injects `src/lib/macle-h5-bridge.js` into `index.html` to bridge `uni.*` native calls (`login` → `ma.getAuthCode`, `getUserProfile` → `ma.getOpenUserInfo`, `scanCode`, `chooseImage`, `exitMiniProgram`, etc.) onto Macle's H5 JSSDK.
  - Added unit tests in `tests/transformers.test.cjs` and `tests/h5.test.cjs`.

### VS Code Extension (`vscode-macle-uni-mp`)
- **Desktop-Only Simulator (`vscode-macle-uni-mp/src/extension.ts`, `vscode-macle-uni-mp/package.json`):**
  - Removed the embedded in-VS-Code simulator webview and the `macle.simulator.openIn` / `macle.simulator.type` settings. **Build & Run with Simulator** now always opens the standalone Macle desktop simulator (Electron window) — on Linux, macOS, and Windows — with no embedded panel and no silent browser fallback.
  - The desktop simulator is spawned with an IPC channel and a cleaned environment (`ELECTRON_RUN_AS_NODE` removed, `DISPLAY`/`XAUTHORITY` auto-detected from the X11 socket on Wayland sessions), and rebuilds refresh the running window in place via `refresh-simulator`.
  - When the desktop simulator cannot start (missing executable, headless machine), the extension shows an explicit **Open Web Simulator** button instead of silently switching; `Macle: Open Web Simulator` remains available as an explicit opt-in.
- **Partial API Field Warnings (`vscode-macle-uni-mp/src/diagnostics.ts`):**
  - Added `partial-api-field:<apiName>` `Warning` diagnostics (surfaced in the VS Code **Problems** window) when calling `status === 1` APIs with unsupported input options (e.g. `uni.request({ enableHttp2: true })`, `uni.navigateTo({ routeType })`, `uni.showModal({ placeholderText })`) or accessing missing return-value fields via `success(res)` callbacks, destructuring, or variable assignments (e.g. `res.safeArea`, `res.cookies`).
  - Enabled **Open reference** and **Wrap in `#ifndef MP-MACLE`** quick fixes for `partial-api-field` diagnostics.

### AI Development Skill (`skill/`)
- Added the `uniapp-macle` skill suite in `skill/SKILL.md` and `skill/references/` (`project-setup-and-config.md`, `vue3-and-templates.md`, `components-and-maui.md`, `apis-and-auth.md`, `debugging-and-verification.md`).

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
