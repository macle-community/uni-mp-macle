# Project Setup & Configuration (Uni-App + Macle)

## 1. Recommended Project Structure

```text
my-uniapp-macle/
├── package.json
├── vite.config.ts              # Registers uni() and @macle/uni-mp
├── tsconfig.json
└── src/
    ├── App.vue                 # App lifecycle (onLaunch, onShow, onHide) & global styles
    ├── main.ts                 # createSSRApp(App) + Pinia
    ├── manifest.json           # AppID & mp-weixin settings
    ├── pages.json              # Routes, tabBar, globalStyle, subPackages
    ├── static/                 # Images, fonts (kept in src/static/)
    ├── stores/                 # Pinia stores
    ├── services/               # uni.request / auth / API wrappers
    ├── components/             # Reusable Vue 3 components
    └── pages/
        └── index/
            └── index.vue
```

---

## 2. Vite, CLI & HBuilderX Setup

### `vite.config.ts` / `vite.config.js`
```ts
import { defineConfig } from 'vite';
import uni from '@dcloudio/vite-plugin-uni';
import uniMacle from '@macle/uni-mp';

export default defineConfig({
  plugins: [
    uni(),
    uniMacle({
      isAutoOpenReport: true, // Opens HTML compatibility report after build
      // es5: false,          // Defaults to es6: true in project.config.json
      // sourceMaps: false,   // Or UNI_MACLE_SOURCE_MAPS=true
    }),
  ],
});
```

### CLI Commands (`@macle/uni-mp`)
```bash
# Development watch build -> dist/dev/mp-macle
npx uni-macle

# Production build -> dist/build/mp-macle
npx uni-macle build
```

### HBuilderX `package.json` Script
```json
{
  "uni-app": {
    "scripts": {
      "mp-macle": {
        "title": "Macle MiniProgram",
        "env": {
          "UNI_PLATFORM": "mp-weixin",
          "UNI_CUSTOM_PLATFORM": "mp-macle"
        },
        "define": {
          "MP-MACLE": true
        }
      }
    }
  }
}
```

---

## 3. Conditional Compilation (`MP-MACLE`)

Use conditional compilation whenever behavior differs between Macle and WeChat/H5:

- **Templates**: `<!-- #ifdef MP-MACLE --> ... <!-- #endif -->`
- **Scripts / JSON**: `// #ifdef MP-MACLE` ... `// #endif`
- **Styles**: `/* #ifdef MP-MACLE */ ... /* #endif */`

---

## 4. `pages.json` Compatibility Rules

### Global (`pages.json` root / `globalStyle`)
- **Supported**: `pages`, `entryPagePath`, `subPackages` (`subpackages` is auto-normalized to `subPackages`), `window`, `tabBar`.
- **Unsupported (`status: 2`) — omit or wrap in `#ifndef MP-MACLE`**:
  `networkTimeout`, `debug`, `functionalPages`, `workers`, `requiredBackgroundModes`, `plugins`, `preloadRule`, `resizable`, `navigateToMiniProgramAppIdList`, `permission`, `sitemapLocation`.

### Per-Page `style`
- **Safe**: `navigationBarTitleText`, `navigationBarBackgroundColor`, `navigationBarTextStyle`, `navigationStyle`, `enablePullDownRefresh`.
- **Unsupported (`status: 2`) — omit or wrap in `#ifndef MP-MACLE`**:
  `backgroundColor`, `backgroundTextStyle`, `backgroundColorTop`, `backgroundColorBottom`, `onReachBottomDistance`, `pageOrientation`, `disableScroll`, `disableSwipeBack`.

---

## 5. `manifest.json` & `project.config.json`

- Configure `"mp-weixin"` in `src/manifest.json` cleanly (`appid`, `setting.urlCheck`, etc.), because `@macle/uni-mp` transforms the `mp-weixin` build output.
- In emitted `project.config.json`, `@macle/uni-mp` ensures `setting.es6 = true` and `setting.es5 = false` unless `es5: true` is passed to `uniMacle(...)`.
