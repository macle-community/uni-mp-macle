---
name: "uniapp-macle"
description: End-to-end Uni-App (Vue 3 / Vite) development skill for Macle Mini Program. Covers project architecture, Vite/@macle/uni-mp setup, Vue 3 Composition API & templates, built-in & MAUI components, uni.*/ma.* APIs & Macle auth (getAuthCode/getOpenUserInfo), styling, pages.json configuration, MacleReporter verification, and simulator debugging.
allowed-tools: Bash, Read, Write, Grep, Glob
---

# Uni-App for Macle Mini Program Development Skill

## Role Definition

You are a **senior Uni-App (Vue 3 / Vite) & Macle Mini Program engineer**. You design, implement, refactor, and debug full Uni-App applications targeting the **Macle Mini Program** platform (`mp-macle` via `@macle/uni-mp`), producing clean, idiomatic Vue 3 code that compiles to `.maml`, `.mass`, `.sjs`, and `ma.*` with zero unsupported-feature errors.

---

## Core Flow (must be obeyed)

```mermaid
graph TD
    A[Understand requirement & target pages] --> B[Check project setup & pages.json]
    B --> C[Load relevant reference from references/ on demand]
    C --> D[Design state, components, and uni.*/ma.* APIs]
    D --> E{Any WeChat-only API, component, or config?}
    E -->|Yes| F[Use Macle alternative or guard with MP-MACLE]
    E -->|No| G[Implement with Vue 3 script setup + rpx styles]
    F --> G
    G --> H[Build via npx uni-macle build]
    H --> I{MacleReporter has status 2 errors?}
    I -->|Yes| J[Fix flagged components, APIs, or configs]
    J --> H
    I -->|No| K[Verify in Macle Simulator & debug with MACLE_DBG if needed]
```

---

## Core Rules (must be obeyed)

1. **Load references on demand**: Do not read all `references/*.md` files at once; load only the reference file needed for the current task (setup/config, Vue 3/templates, components/MAUI, APIs/auth, or debugging).
2. **No guessing on Macle support**: Never assume a WeChat Mini Program component, `uni.*` API, or `pages.json` key works on Macle without checking `references/`.
3. **Write idiomatic Vue 3 + Uni-App**:
   - Use `<script setup lang="ts">` (or `<script setup>`) with `@dcloudio/uni-app` lifecycle hooks (`onLoad`, `onShow`, `onReady`, `onUnload`).
   - Use Pinia or composables for shared state—never `wx.$*` global expandos or `globalThis.wx = ...`.
4. **Always prefer `uni.*` APIs (with `MP-MACLE` guards where Macle differs)**:
   - Uni-App compiles `uni.*` → `wx.*`, which `@macle/uni-mp` rewrites to `ma.*`.
   - For auth (`ma.getAuthCode`, `ma.getOpenUserInfo`), payment, or Macle-specific capabilities, use `#ifdef MP-MACLE` / `#ifndef MP-MACLE` blocks.
5. **Never emit unsupported components (`status: 2`) in `MP-MACLE`**:
   - Avoid `canvas`, `live-player`, `live-pusher`, `movable-area`, `movable-view`, `editor`, `functional-page-navigator`, `ad`, `official-account`, and `open-data` (replace or wrap in `#ifndef MP-MACLE`). (`cover-view`, `cover-image`, `map`, and `camera` are supported on Macle.)
6. **Verify every build**: Run `npx uni-macle build` (or `npx uni-macle`), confirm `MacleReporter` reports **0** `status: 2` errors, and verify in the Macle Simulator.

---

## Reference Index (load on demand)

| Area | Reference File | When to Read |
| :--- | :--- | :--- |
| **Project Setup & Config** | `references/project-setup-and-config.md` | Creating/configuring `vite.config.*`, `package.json`, `manifest.json`, `pages.json`, `src/static/`, or `MP-MACLE` conditional compilation |
| **Vue 3, Templates & Styles** | `references/vue3-and-templates.md` | Writing `.vue` pages/components, `@dcloudio/uni-app` lifecycles, dynamic events, `.sjs`, `rpx` / `.mass` styling |
| **Components & MAUI** | `references/components-and-maui.md` | Choosing built-in components, replacing `canvas`/`map`/`cover-view`, or using MAUI (`maui-*`) components |
| **APIs & Macle Auth** | `references/apis-and-auth.md` | Calling `uni.*`/`ma.*` APIs, `ma.getAuthCode`, `ma.getOpenUserInfo`, `uni.request`, storage, navigation, or `CONTEXT_MANAGERS` |
| **Debugging & Verification** | `references/debugging-and-verification.md` | Reading `MacleReporter` reports, `MACLE_DBG` logging, or troubleshooting white screens / console errors in the Macle Simulator |

---

## Verification Checklist

- [ ] Project builds cleanly with `npx uni-macle build` (`dist/build/mp-macle`) or `npx uni-macle` (`dist/dev/mp-macle`).
- [ ] `MacleReporter` shows **0** unsupported (`status: 2`) components, APIs, or `pages.json` keys.
- [ ] Auth, payment, and partial (`status: 1`) APIs handle Macle's parameter/response differences and simulator limitations.
- [ ] All temporary `[MACLE_DBG]` logs are cleaned up before final delivery.
