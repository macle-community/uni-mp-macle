# APIs, Networking & Macle Auth Guide

## 1. How API Calls Work

- Write standard `uni.*` calls (`uni.request`, `uni.getStorageSync`, `uni.navigateTo`, etc.). Uni-App compiles them to `wx.*`, and `@macle/uni-mp` rewrites `wx.*` → `ma.*`.
- **Never** assign `globalThis.wx = ...` (assignment targets are skipped by AST transform) or store state on `wx.$*` (redirected to `globalThis.__macleUniCache`).

---

## 2. Macle Authentication (`getAuthCode` & `getOpenUserInfo`)

`@macle/uni-mp` automatically wraps `wx.login` → `ma.getAuthCode` (defaulting `scopes` to `['AUTH_BASE']` and returning both `res.code` and `res.authCode`) and `wx.getUserProfile` → `ma.getOpenUserInfo` (stripping `lang`/`desc` and normalizing `res.userInfo` defaults). **However**, host-app/SaaS integration is still required:

### `ma.getAuthCode` (Macle >= 24.3.0)
- **Required**: `scopes` (non-empty `string[]`, e.g. `['AUTH_BASE']` or `['AUTH_USER']`).
- **Success**: `{ errMsg: 'getAuthCode: ok', authCode: string }`.
- **Caveats**:
  - Requires SaaS platform & host-app silent-login integration.
  - **Does NOT work in the Simulator** for site-specific scopes (error codes `1201000`–`1201008`); test auth on a real host app build.

```ts
// #ifdef MP-MACLE
ma.getAuthCode({
  scopes: ['AUTH_BASE'],
  success: (res) => { /* send res.authCode to backend */ },
  fail: (err) => { /* handle err.errno / err.errMsg */ },
});
// #endif
```

---

## 3. Networking, Storage & Navigation Patterns

- **HTTP (`uni.request`)**: Wrap `uni.request` in a typed service helper with base URL, auth headers, timeout, and unified error handling. Keep options standard (`url`, `method`, `data`, `header`, `timeout`).
- **Storage**: Use `uni.setStorageSync` / `uni.getStorageSync` / `uni.removeStorageSync` (or async equivalents) with a small typed wrapper.
- **Navigation**:
  - `uni.navigateTo({ url: '/pages/detail/index?id=1' })` (max 10-level page stack; cannot target `tabBar` pages).
  - `uni.switchTab({ url: '/pages/home/index' })` for `tabBar` pages.
  - `uni.redirectTo`, `uni.reLaunch`, `uni.navigateBack`.

---

## 4. Partial & Unsupported APIs

### Partially Supported (`status: 1` — 32 APIs)
**What "Partially Supported" means**: The API **works on Macle**, **but** differs from WeChat Mini Program in one of three ways:
1. **Missing input parameters (`参数缺失`)** — WeChat-only options are ignored or unsupported.
2. **Missing return-value fields (`返回值缺失`)** — Some response properties present on WeChat are absent/undefined on Macle.
3. **Different API name + signature (`命名不同/参数缺失`)** — Renamed in Macle with different required params/returns.

Keep parameters minimal and guard optional response fields:
- **Key concrete differences**:
  - `request`: Missing params (`responseType`, `enableHttp2`, `enableQuic`, `enableCache`, `enableHttpDNS`, `httpDNSServiceId`, `enableChunked`, `forceCellularNetwork`, `useHighPerformanceMode`, `enableProfile`, `redirect`) and return fields (`header`, `cookies`, `profile`).
  - `getSystemInfo` / `getSystemInfoSync`: Missing return fields (`safeArea`, `SDKVersion`, `version`, `platform`, `fontSizeSetting`, `benchmarkLevel`, `bluetoothEnabled`, `locationEnabled`, `wifiEnabled`, `host`, `enableDebug`, `deviceOrientation`, permission `*Authorized` flags).
  - `navigateTo`: Missing `routeType` param.
  - `showModal`: Missing `placeholderText` param (editable modal prompt).
  - `login` → `getAuthCode` & `getUserProfile` → `getOpenUserInfo`: Different API name, required params (`scopes`), and response shape (`authCode`).
- **Full list (32)**:
  - **Network**: `request`, `downloadFile`, `uploadFile`, `connectSocket`
  - **UI & Navigation**: `navigateTo`, `navigateToMiniProgram`, `showModal`, `hideToast`, `hideLoading`, `pageScrollTo`, `loadFontFace`, `getMenuButtonBoundingClientRect`
  - **System & Auth**: `getSystemInfo`, `getSystemInfoSync`, `getLaunchOptionsSync`, `getSetting`, `openSetting`, `reportEvent`, `login` (`getAuthCode`), `getUserProfile` (`getOpenUserInfo`)
  - **Media, Files & Location**: `previewImage`, `compressImage`, `chooseVideo`, `getLocation`, `getFileInfo`, `FileSystemManager.getFileInfo`, `openDocument`, `RecorderManager.start`, `CameraContext.startRecord`, `CameraContext.stopRecord`
  - **Bluetooth**: `openBluetoothAdapter`, `startBluetoothDevicesDiscovery`

### Unsupported (`status: 2` — 220 APIs)
Do **not** call unconditionally; wrap in `// #ifndef MP-MACLE` or runtime-check `typeof ma?.<api> === 'function'`:
- Canvas (`createCanvasContext`, `canvasToTempFilePath`, `canvasGetImageData`, `canvasPutImageData`)
- WeChat Pay (`requestPayment`), `getWeRunData`, `chooseAddress`, `chooseInvoiceTitle`, `openCustomerServiceChat`, `getExtConfig`, `addPhoneContact`, `sendBizRedPacket`, `join1v1Chat`, `startFacialRecognitionVerify`.
