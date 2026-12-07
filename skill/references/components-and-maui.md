# Built-in Components & MAUI Library for Macle

## 1. Built-in Component Matrix (`rules.ts`)

### Fully Supported (`status: 0` — 18 components)
Safe to use with standard Uni-App props:
- **Layout & Content**: `view`, `cover-view`, `cover-image`, `text`, `icon`, `rich-text`
- **Forms**: `picker`, `picker-view-column`, `radio`, `radio-group`, `checkbox-group`, `switch`, `label`, `textarea`
- **Media, Map & Lists**: `swiper-item`, `audio`, `camera`, `map`

### Partially Supported (`status: 1` — 12 components)
Usable, but stick to core props and avoid WeChat-only attributes:
- `button`: Avoid WeChat-only `open-type` (`contact`, `launchApp`, `chooseAvatar`, `getPhoneNumber`, `getUserInfo`, `openSetting`) and their callbacks (`@getuserinfo`, `@getphonenumber`, `@contact`, `@opensetting`, `@launchapp`, `@chooseavatar`).
- `scroll-view`: Vertical scrolling requires a fixed height in CSS/MASS.
- `swiper`, `input`, `form`, `slider`, `progress`, `picker-view`, `navigator`, `image` (JPG, PNG, SVG, GIF), `video` (no same-layer rendering—do not overlay complex views on top), `web-view` (fills entire page).

### Unsupported (`status: 2` — 10 components)
**Never emit directly in `MP-MACLE`**—replace or wrap in `<!-- #ifndef MP-MACLE -->`:

| Unsupported | Macle Replacement |
| :--- | :--- |
| `canvas` | DOM/CSS layout, SVG `<image>`, or `<web-view>` |
| `live-player`, `live-pusher` | Guard with `#ifndef MP-MACLE` |
| `movable-area`, `movable-view` | CSS transforms + touch events on `view` |
| `editor` | `textarea` or rich editor inside `web-view` |
| `functional-page-navigator` | Standard `navigator` |
| `ad`, `official-account`, `open-data` | WeChat-only; guard with `#ifndef MP-MACLE` |

---

## 2. Using MAUI Components in Uni-App

When MAUI (`Macle_DevSuite_UI`) is installed in the project (e.g. via VS Code **Macle: Configure MAUI UI Library** or manual copy + `pages.json` `usingComponents`):
- Register `maui-*` components in `pages.json` under the page's `style.usingComponents` (or `globalStyle.usingComponents`).
- Common MAUI components include: `maui-button`, `maui-cell`, `maui-cell-group`, `maui-checkbox`, `maui-checkbox-group`, `maui-col`, `maui-row`, `maui-dialog`, `maui-divider`, `maui-empty`, `maui-field`, `maui-icon`, `maui-image`, `maui-list`, `maui-list-item`, `maui-loading`, `maui-modal`, `maui-overlay`, `maui-popup`, `maui-progress`, `maui-radio`, `maui-radio-group`, `maui-sidebar`, `maui-sidebar-item`, `maui-slider`, `maui-stepper`, `maui-steps`, `maui-sticky`, `maui-switch`, `maui-tab`, `maui-tabs`, `maui-tag`, `maui-title-bar`, `maui-toast`.
- Use standard Vue attribute bindings and `@tap` / `@change` events as documented by MAUI.
