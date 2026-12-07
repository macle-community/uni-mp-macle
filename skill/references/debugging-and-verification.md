# Debugging & Verification Guide (Uni-App + Macle)

## 1. Build & `MacleReporter` Triage

1. Run `npx uni-macle build` (production) or `npx uni-macle` (dev watch).
2. Inspect the generated HTML compatibility report from `MacleReporter`:
   - **`status: 0` (Supported)**: Safe.
   - **`status: 1` (Partial)**: Check missing parameters/props or renamed APIs (`login` → `getAuthCode`, `getUserProfile` → `getOpenUserInfo`).
   - **`status: 2` (Unsupported)**: **Must fix** before release—replace with a Macle-supported alternative or wrap in `MP-MACLE` conditional compilation.

---

## 2. Temporary Debug Logging Convention (`MACLE_DBG`)

When diagnosing runtime issues, insert single-line tagged logs so they can be easily located and removed afterward:

```ts
console.log('[MACLE_DBG] PageName - description', payload);
```

Insert at:
- Page `onLoad` / `onReady`
- Key user interactions (button taps, form submits)
- Before/after `uni.request` and `ma.getAuthCode`
- Before/after `uni.navigateTo` / `uni.switchTab`

**Always remove all `[MACLE_DBG]` logs once verification passes.**

---

## 3. Common Macle Simulator Issues

### White Screen After Simulator Starts
- [ ] Verify the page path is registered in `pages.json` `pages` (or `subPackages`).
- [ ] Verify the home page (`entryPagePath` / first entry in `pages`) exists.
- [ ] Check for synchronous JS errors in `onLoad` / `<script setup>`.
- [ ] Check for `undefined` variables referenced in `<template>` (initialize refs with defaults).

### Event Handler Not Firing
- [ ] If using dynamic event bindings, verify the event is in the 14-event whitelist (`tap`, `longpress`, `touchstart`, `touchmove`, `touchend`, `touchcancel`, `input`, `change`, `confirm`, `submit`, `focus`, `blur`, `scroll`).
- [ ] Prefer static Vue bindings (`@tap="handler"`).

### Auth (`getAuthCode`) Fails in Simulator
- [ ] `ma.getAuthCode` returns `1201000`–`1201008` in the simulator for host-app/site scopes (`Simulator: No` in Macle docs). Test real login flows on a host app build or mock auth in dev mode.
