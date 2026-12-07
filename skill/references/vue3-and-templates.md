# Vue 3, Templates & Styling Best Practices for Macle

## 1. Vue 3 Composition API & Lifecycles

Always use `<script setup>` with `@dcloudio/uni-app` hooks for pages:

```vue
<script setup lang="ts">
import { ref } from 'vue';
import { onLoad, onShow, onReady, onUnload } from '@dcloudio/uni-app';

const title = ref('Home');

onLoad((query) => {
  // Read route params from query
});

onReady(() => {
  // DOM / component tree is ready
});
</script>
```

- **Avoid** raw WeChat `Component({ lifetimes, observers, behaviors })` in new code. (If legacy components use it, `@macle/uni-mp` strips `'wx://form-field'` from `behaviors` and shims `lifetimes` + `observers`, but native Vue 3 `watch` / `onLoad` / `onReady` / `onUnload` are far more reliable.)
- **Avoid** undefined template bindings: initialize all reactive refs with safe defaults (`''`, `[]`, `{}`), because undefined template expressions can cause render-layer errors in Macle.

---

## 2. Template Rules (`.vue` → `.wxml` → `.maml`)

- `@macle/uni-mp` rewrites `wx:` → `ma:`, `wx-` → `ma-`, `<wxs>` → `<sjs>`, `.wxs` → `.sjs`, and `.wxml` → `.maml`.
- **Dynamic Event Whitelist (14 events)**:
  Dynamic handler bindings (`bind<ev>="{{expr}}"`) are only routed for:
  `tap`, `longpress`, `touchstart`, `touchmove`, `touchend`, `touchcancel`, `input`, `change`, `confirm`, `submit`, `focus`, `blur`, `scroll`.
  - **Do**: Use standard Vue event handlers (`@tap="onTap(item)"`, `@input="onInput"`).
  - **Don't**: Use dynamic handler expressions on custom events outside those 14 names.
- **WXS / SJS**: Avoid `.wxs` unless needed for gesture/rendering performance; if used, keep it strictly ES5-compatible.

---

## 3. Styling Rules (`.wxss` → `.mass`)

- **Units**: Use `rpx` (750rpx = full screen width) for responsive sizing and `px` for 1px borders/hairlines. (`@macle/uni-mp` also auto-converts `rem` → `rpx` at `1rem = 32rpx` by default, and prepends `page { height: 100%; }` to `app.mass`.)
- **Selectors**:
  - Use flat **class selectors** (`.card-header`, `.btn-primary`).
  - Avoid universal selectors (`*`), complex attribute selectors, and deep tag/descendant chains—mini-program WebViews may drop or misapply them.
- **Imports & Assets**:
  - `@import` and `url(...)` referencing `.wxss` are rewritten to `.mass`.
  - Keep images and fonts in `src/static/` and reference them with `/static/...`.
- **Scrollable Containers**:
  - Give `<scroll-view scroll-y>` an explicit height (e.g., `height: 600rpx;` or `flex: 1; height: 100%;`) in CSS/MASS.
