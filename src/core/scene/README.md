# `MacleScene` — Pooled SJS Pseudo-Canvas Guide

`MacleScene` gives you a complete **zero-`<canvas>` 2D/3D scene & VFX engine** for Macle (`mp-macle`), WeChat (`mp-weixin`), and H5:

- **60fps View-thread gestures (0 `setData`):** Drag tracking with popping `#ms-cursor` ring, 3-dot fading trail (`showTrail`), and free **360° 3D orbit camera** (`mode="orbit"` + `perspective`).
- **Pre-allocated 2D/3D sprite & text pool:** Up to `128` reusable slots supporting `x`/`y`/`z`, `rx`/`ry`/`rotation`, colors, shapes, and floating text labels (zero `v-if` churn).
- **8 GPU-only animation presets:** `pop`, `pulse`, `shake`, `recoil`, `floatUp`, `burst`, `flip`, and `slideTo` with twin-class instant retrigger and compact `ms-d0`–`ms-d23` delay buckets.
- **High-efficiency batching:** Single-commit `applyBatch()`, ring-buffer `emitBurst()` / `emitPopup()`, batched `flushExpired()` auto-cleanup, and automatic `.ms-dense` tuning (`poolSize >= 64`).

---

## 1. Why It Exists (The Dual-Thread Problem)

Mini-programs split execution across two threads:

| Thread | Runs | Cost |
|---|---|---|
| **View thread** (`scene.wxs` → `scene.sjs`) | Touch events, `setStyle({ transform })`, CSS animations | **Instant (60fps, 0 `setData`)** |
| **Logic thread** (Vue 3 / TypeScript) | Game rules, state, `setData()` | **Expensive JSON bridge** |

If you bind `@touchmove` directly to Vue JS, every pixel of finger movement crosses the bridge. `MacleScene` solves that by splitting the work cleanly:

```text
User drags finger
   │
   ▼
[View thread: scene.wxs]
  • Moves #ms-cursor immediately with translate3d()  ← 60fps, 0 setData
  • Drops tiny jitter (< 10px: dx² + dy² < 100)
  • Sends { type, x, y } ONLY when finger moves ≥ 10px
   │
   ▼
[Logic thread: MacleScene.vue]
  • Measures #ms-root once via measureElement() (lazy fallback on first touch)
  • Converts (x, y) → (row, col) using hitTestGrid()
  • If still inside the same cell & cellOnlyMove=true → stops (0 emit, 0 setData)
  • Otherwise emits @gesture({ type, x, y, row, col, changedCell })
   │
   ▼
[Your Page / Game]
  • Runs pure-TS game logic on discrete cell changes only
  • Optionally updates pooled sprite nodes via setNode() / setNodes()
```

---

## 2. API Reference

### Props
| Prop | Type | Default | Description |
|---|---|---|---|
| `poolSize` | `number` | `32` | Pre-allocated `<view>` slots (`1..128`). Unused nodes stay parked offscreen (`translate3d(-9999px, -9999px, 0)`). |
| `rows` | `number` | `0` | Grid row count. When both `rows > 0` and `cols > 0`, enables automatic `(x, y) → (row, col)` hit-testing. |
| `cols` | `number` | `0` | Grid column count. |
| `showCursor` | `boolean` | `true` | Shows the 60fps green `#ms-cursor` ring under the user's finger during drag (pops to `1.12×` on press). |
| `showTrail` | `boolean` | `false` | Enables a 3-dot fading drag trail (`#ms-t-0..2`) driven **entirely** on the View thread inside `scene.wxs` (0 `setData`). |
| `cellOnlyMove` | `boolean` | `true` | When `rows`/`cols` are set, suppresses `move` events until the finger enters a **different** cell. |
| `mode` | `'drag' \| 'orbit'` | `'drag'` | `'drag'` drives cursor/trail + grid events; `'orbit'` rotates `#ms-stage` freely in 3D on the View thread (0 `setData`). |
| `perspective` | `number` | `950` | CSS perspective distance (px) applied to `#ms-root` when `mode="orbit"`. |
| `debug` | `boolean` | `false` | Shows a compact live HUD (`active/poolSize nodes · last=<count>`) in the bottom-left corner. |

### Events
| Event | Payload |
|---|---|
| `@gesture` | `SceneGesturePayload` — `{ type: 'start' \| 'move' \| 'end' \| 'tap', x, y, row, col, changedCell }` |
| `@animEnd` | `SceneAnimEndPayload` — `{ id, preset }` fired on native `@animationend` or batched safety flush (ephemeral presets `burst` and `floatUp` auto-park offscreen) |

### Exposed Methods (via `ref`)
| Method | Description |
|---|---|
| `setNode(node: SceneNode)` | Moves/styles one pooled slot (`id: 0..poolSize-1`, supports optional 3D `z`, `rx`, `ry`). |
| `setNodes(nodes: SceneNode[])` | Batch-updates multiple pooled slots in a **single** `setData` commit. |
| `animateNode(id, anim)` | Triggers a GPU-only CSS preset with twin-class instant retrigger & compact `ms-d0..ms-d23` delay buckets. |
| `applyBatch(nodes, anims?)` | Updates node geometry/text **and** triggers animations in a **single** `setData` commit. |
| `emitBurst(cx, cy, count, palette, radius?, size?)` | Ring-buffered radial burst helper — zero manual slot index tracking. |
| `emitPopup(x, y, text, color?, durationMs?)` | Ring-buffered floating text popup helper. |
| `setCamera(cam)` / `resetCamera()` | Pan (`x`, `y`), zoom, and 3D rotate (`rx`, `ry`, `rz`) the entire stage with optional smooth `durationMs`. |
| `shakeCamera(intensity?, durationMs?)` | Fires a GPU camera shake impulse across the whole scene. |
| `flashCamera(color?, durationMs?)` | Triggers a full-stage hit flash overlay (zero child churn). |
| `spawnShockwave(cx, cy, radius?, color?, durationMs?)` | Expands a radial shockwave ring from `(cx, cy)`. |
| `sequence(id, steps)` | Chains sequential `{ anim, waitMs }` steps on a slot (timers auto-cleared on unmount/reset). |
| `clearNode(id: number)` | Parks one slot back offscreen and cancels its pending flush. |
| `clearPool()` | Parks all slots back offscreen and resets the ring cursor & flush timer. |
| `remeasure(after?)` | Re-measures `#ms-root` bounding rect (call after layout/orientation/zoom changes). |
| `onSceneEvent(payload)` | Internal bridge callback called by `scene.wxs`. |

### `SceneNode` Shape
```ts
interface SceneNode {
  id: number            // Pool slot index (0..poolSize-1)
  shape: 'rect' | 'circle' | 'line'
  x: number             // px relative to #ms-root
  y: number             // px relative to #ms-root
  z?: number            // px along Z axis (3D translate3d)
  width: number         // px
  height: number        // px
  rotation?: number     // Z-axis degrees
  rx?: number           // X-axis 3D degrees
  ry?: number           // Y-axis 3D degrees
  opacity?: number      // 0..1 (default 1)
  color?: string        // CSS color/gradient (default '#82c93c')
  radius?: string       // CSS border-radius (circles force '50%')
  zIndex?: number       // default 2
  text?: string         // Optional centered label (e.g. '+100' floating popup)
  textColor?: string    // Text color for optional label
}
```

### Animation Presets & Choreography
GPU-only `@keyframes` in `presets.scss` animate **only** `transform` and `opacity` on the inner `.ms-node-inner` wrapper (so relative effects like `shake`/`pop`/`burst` never overwrite the outer node's world position `translate3d(x, y, z)`).

- **Compact delay buckets (`ms-d0`–`ms-d23`, `35ms` step):** Replaces inline `--ms-delay:Xms` strings to shrink `setData` JSON by ~50–65% on staggered waves.
- **Instant retrigger:** Alternating twin classes (`ms-anim-<preset>` / `ms-anim-<preset>-b`) ensure rapid back-to-back calls always replay immediately.
- **Batched cleanup flush:** A single coalesced `flushExpired()` timer parks all finished ephemeral nodes (`burst`, `floatUp`) in **1 `setData` commit** (plus native `@animationend`).
- **Dense mode:** Automatically adds `.ms-dense` when `poolSize >= 64` to skip box-shadow churn.

| Preset | Default Duration | Custom Params | Use Case |
|---|---|---|---|
| `pop` | `280ms` | `scale` | Piece spawn, reward appear |
| `pulse` | `360ms` | `scale` | Hint glow, selected feedback |
| `shake` | `340ms` | `dx` | Invalid move / blocked tap |
| `recoil` | `240ms` | `dx`, `dy` | Impact / arrow bounce |
| `floatUp` | `700ms` | `dx`, `dy`, `scale` | Floating `+100` / combo text |
| `burst` | `480ms` | `dx`, `dy`, `scale` | Particle confetti explosion |
| `flip` | `420ms` | `rotation` | Card / tile flip |
| `slideTo` | `260ms` | `durationMs`, `delayMs` | Smooth GPU transition to new `(x, y)` |

Pure-TS choreography helpers (`src/presentation/ui/scene/choreography.ts`):
```ts
import { spawnBurst, spawnFloatingText, spawnTrail, staggerWave } from '@/presentation/ui'

// Radial particle burst + floating score in ONE setData commit
const burst = spawnBurst(0, 8, cx, cy, ['#82c93c', '#f5c63d', '#3b82f6'], 46, 32)
const popup = spawnFloatingText(8, cx, cy - 12, '+100', '#16a34a')
sceneRef.value?.applyBatch([...burst.nodes, popup.node], [...burst.anims, { id: 8, anim: popup.anim }])

// Staggered wave across existing node slots
sceneRef.value?.applyBatch([], staggerWave([0, 1, 2, 3], 'pop', 50))
```

---

## 3. Examples

### Example A — Grid Drag Game (like Flow Free)
```vue
<script setup lang="ts">
import { MacleScene, type SceneGesturePayload } from '@/presentation/ui'

function onGesture(e: SceneGesturePayload): void {
  if (e.type === 'start' && e.row >= 0) {
    // Pick up dot at (e.row, e.col)
  } else if (e.type === 'move' && e.changedCell && e.row >= 0) {
    // Only fires when entering a NEW cell!
  } else if (e.type === 'end') {
    // Save state / finalize stroke
  }
}
</script>

<template>
  <MacleScene :rows="5" :cols="5" :pool-size="16" show-cursor @gesture="onGesture">
    <view class="board"><!-- your grid cells --></view>
  </MacleScene>
</template>
```

### Example B — Drawing Pooled Sprites / Particles
```ts
import { ref } from 'vue'
import { MacleScene, type SceneNode } from '@/presentation/ui'

const sceneRef = ref<InstanceType<typeof MacleScene> | null>(null)

function showBurst(cx: number, cy: number): void {
  const nodes: SceneNode[] = [
    { id: 0, shape: 'circle', x: cx - 18, y: cy - 18, width: 14, height: 14, color: '#82c93c' },
    { id: 1, shape: 'circle', x: cx + 12, y: cy - 10, width: 10, height: 10, color: '#f5c63d' }
  ]
  sceneRef.value?.setNodes(nodes) // single setData call!
}

function hideBurst(): void {
  sceneRef.value?.clearPool()
}
```

### Example C — Drawing a Rotated Line Segment (`computeSegment`)
```ts
import { computeSegment } from '@/presentation/ui/scene/math'

const seg = computeSegment(x1, y1, x2, y2)
sceneRef.value?.setNode({
  id: 0,
  shape: 'line',
  x: seg.midX - seg.length / 2,
  y: seg.midY - 3,
  width: seg.length,
  height: 6,
  rotation: seg.angleDeg,
  radius: '3px',
  color: '#3b82f6'
})
```

### Example D — Zero-Index Ring-Buffer Helpers (`emitBurst` / `emitPopup`)
```ts
const sceneRef = ref<InstanceType<typeof MacleScene> | null>(null)

function onScore(x: number, y: number): void {
  sceneRef.value?.emitBurst(x, y, 8, ['#82c93c', '#f5c63d', '#3b82f6'], 46, 10)
  sceneRef.value?.emitPopup(x, y - 14, '+100', '#16a34a', 700)
}
```

### Example F — Canvas 2D Command Buffer (`getContext()`)
```ts
const ctx = sceneRef.value!.getContext()
ctx.beginFrame(true) // auto-clears unused slots on commit
  .drawRect(0, 20, 20, 80, 40, { color: '#3b82f6', strokeColor: '#fff', strokeWidth: 2, radius: '8px' })
  .drawCircle(1, 140, 80, 24, { color: '#82c93c' })
  .drawLine(2, 20, 20, 140, 80, 4, '#f59e0b')
  .drawImage(3, '/static/games/ludo.png', 180, 40, 48, 48)
  .drawText(4, 'HP 100', 140, 32, { textColor: '#18181b' })
  .commit() // ONE setData call!

const hit = sceneRef.value!.hitTestNode(tapX, tapY) // { nodeId, localX, localY } | null
```

### Example E — Free 360° 3D Orbit Stage (`mode="orbit"`)
```vue
<MacleScene mode="orbit" :perspective="950" :pool-size="16" @gesture="onTap">
  <view class="cube-3d"><!-- 3D faces with preserve-3d --></view>
</MacleScene>
```

---

## 4. Macle Rules & Pitfalls (Read Before Using!)

1. **Always import `MacleScene.vue` directly, never from the barrel `@/presentation/ui`:**
   `uni-app`'s MP compiler only registers a component in `usingComponents` (and emits `.js`/`.json`/`.mass`) when imported directly:
   `import MacleScene from '@/presentation/ui/scene/MacleScene.vue'`
   *(Types and pure helpers like `SceneContext`, `spawnBurst` can still be imported from `@/presentation/ui`.)*
2. **Forward `onSceneEvent` with `wxsCallMethods` on Macle host pages:**
   Macle dispatches `ownerInstance.callMethod('onSceneEvent', ...)` to the **owning Page**, not the child component. In your host page add:
   ```ts
   // companion <script lang="ts">
   export default { wxsCallMethods: ['onSceneEvent'] }
   // in <script setup lang="ts">
   function onSceneEvent(e: { type: 'start' | 'move' | 'end' | 'tap'; x: number; y: number }) {
     sceneRef.value?.onSceneEvent(e)
   }
   defineExpose({ onSceneEvent })
   ```
3. **Use plain `@touchmove`, never `@touchmove.stop.prevent` or ternary expressions:**
   `@macle-community/uni-mp >= 1.0.1-beta.4` emits colon syntax (`bind:touchstart`, `bind:touchmove`, `bind:touchend`). In Macle simulator, `catch:touchmove` silently drops `onTouchMove`, and ternary handlers (`cond ? a : b`) break SJS detection. Always bind direct module references (`scene.onTouchMove`). Prevent scrolling with `touch-action: none; user-select: none;` and `"disableScroll": true` in `src/pages.json`.
2. **Never call SJS `setStyle()` on an element that also binds Vue `:style="..."`:**
   On Macle, `el.setStyle({ transform })` can overwrite inline styles (e.g. `grid-template-columns`), collapsing layouts to a blank surface. Always target a separate wrapper (like `#ms-stage`).
3. **Don't rely on `ownerInstance.getDataset()` or `change:metrics` in SJS:**
   In Macle, `ownerInstance` is the owning page/component, so `getDataset()` returns `{}` for child nodes. `MacleScene` avoids this completely by measuring `#ms-root` in JS (`measureElement.ts`).
4. **Vertical-slice isolation (`AGENTS.md`):**
   - **Hub pages** (`src/pages/**`, `src/subpackages/hub-secondary/**`) may import `MacleScene` directly from `@/presentation/ui`.
   - **Games** (`src/subpackages/games/<slug>/`) must stay 100% self-contained — copy `scene.wxs` and `math.ts` into the game's own slice and inline `#ms-cursor` / pool nodes in `index.vue` (which also avoids Macle sibling-component `setData` key collisions and slot-scoping issues).
5. **Never mutate pool size dynamically:**
   Set `poolSize` once (default `32`, hard cap `128`). Use `setNode` / `clearNode` instead of `v-if` to avoid Macle's `removeOldNodeHandler` crashes.
6. **Practical Macle 3D grid ceiling (`40×40` = 1,600 tiles):**
   Real-device testing with `Domino Wave 3D` showed **`40×40` (1,600 live animated tiles)** is the smooth zero-canvas sweet spot. Use bucketed CSS classes (`d0`–`d23`) instead of inline `style` strings, and avoid permanent `will-change` / `preserve-3d` on individual tiles.
7. **Re-measure after layout changes:**
   If a parent scrolls, zooms, or rotates, call `sceneRef.value?.remeasure()`.

---

## 5. Out-of-Scope Hard Limits (Do Not Polyfill in DSL)
Because Macle DSL has no native raster framebuffer, these Canvas 2D APIs are intentionally **out of scope** and should emit compiler warnings in `@macle-community/uni-mp`:
- **`getImageData` / `putImageData` / pixel shaders:** Impossible without a framebuffer. Move pixel processing to build-time/server steps, pre-baked PNGs, or a pure-JS byte buffer only when you already own the source pixels.
- **`globalCompositeOperation` (blend modes):** CSS `mix-blend-mode` is inconsistent across embedded WebViews and undocumented in MCSS. Fake `lighter`/`screen` glows with semi-transparent radial-gradient PNG/SVG sprites; avoid `xor`/`destination-out` masks.
- **1,000+ dynamic immediate-mode strokes per frame:** `setData()` + DOM node churn will stall the JSBridge. Keep active entities in `MacleScene`'s retained-mode pool (`≤ 128` `<view>` nodes), batch static/complex vector geometry (bezier curves, polygons, `clipPath`) into **1 `<image>` `SvgLayer`**, and pre-bake dense particle bursts into **CSS `steps()` sprite sheets** or GIF/APNG overlays.

---

## 5b. 4-Tier 3D Strategy for Macle DSL
1. **Tier 1 — CSS `preserve-3d` inside `MacleScene` (`mode="orbit"`, `orbit-layer="back"`):** Best for compact 3D objects (`Rubik's Scene (MS)`, `Domino Wave 3D`). Use `@keyframes` for slice/tile flips and `scene.wxs` for 60fps zero-`setData` camera orbit.
2. **Tier 2 — Software 2.5D / Low-Poly via `SvgLayer.drawPolygon()` / `drawMesh()`:** Project `(x, y, z) → (sx, sy)` and emit painter-sorted `<polygon>` faces into 1 `<image class="ms-svg-layer" />` node (`≤ 100` faces, zero stair-steps, verified live in Macle simulator via `data:image/svg+xml`).
3. **Tier 3 — Pre-rendered 3D Sprite Turntables (`drawSprite()`):** Play Blender/Three.js-baked sprite sheets via CSS `steps()` at zero runtime GPU cost on both `SceneContext` and `Canvas2DAdapter`.
4. **Tier 4 — True WebGL / Three.js Escape Hatch (`MacleWebGLFallback.vue`):** Thin `<web-view :src="url" @message="..." />` wrapper for hosted HTTPS WebGL pages when shaders, PBR lighting, or arbitrary meshes are required (note: requires allowlisted HTTPS domain and loses native DSL UI layering).

---

## 6. Files
- `MacleScene.vue` — Component host (measurement, hit-testing, pooling, batched cleanup, `getContext()`, `emitBurst`/`emitPopup`, `mode="orbit"`, `orbitLayer`, `svgSrc`, emits)
- `MacleWebGLFallback.vue` — Tier 4 `<web-view>` escape hatch for hosted HTTPS WebGL / Three.js pages
- `canvas2dAdapter.ts` — Pure-TS `createScene2DContext()` subset adapter (`save`/`restore` stack, auto slot IDs, `globalAlpha`, CSS linear/radial gradients, `box-shadow`, `measureText`, `drawSprite`, SVG path/clip flush)
- `svgLayer.ts` — Pure-TS `SvgLayer` builder (`drawPath`, `drawPolygon`, `drawMesh`, `clipPath`, `endClip`, `beginMask`, `endMask`, `toSvg`, `toDataUri`) for Macle `<image>` SVG rendering
- `context.ts` — Pure-TS Canvas 2D command buffer (`SceneContext`: `drawRect`, `drawCircle`, `drawLine`, `drawPolyline`, `drawImage`, `drawText`, `hitTest`, `commit`)
- `styles.ts` — Pure slot/style builders (`buildOuterStyle` 3D/`matrix`, `delayToBucketClass`, twin-class retrigger, stroke, `box-shadow` & image support)
- `presets.scss` — GPU-only CSS keyframes (`transform` & `opacity`), `ms-d0`–`ms-d23` buckets, `.ms-stage`, `.ms-svg-layer`, `.ms-dense`
- `choreography.ts` — Pure-TS helpers (`spawnBurst`, `spawnTrail`, `spawnFloatingText`, `staggerWave`)
- `scene.wxs` — Strict ES5 View-thread driver (`onTouch*` + `onOrbit*`, compiled → `scene.sjs`)
- `math.ts` — Pure helpers (`hitTestGrid`, `computeSegment`, `movedEnough`, `clamp`, `clampPoolSize`)
- `types.ts` — TypeScript interfaces
- `__tests__/canvas2dAdapter.test.ts` — Vitest tests for `Canvas2DAdapter` & `SvgLayer`
- `__tests__/math.test.ts` — Vitest unit tests for geometry helpers
- `__tests__/choreography.test.ts` — Vitest unit tests for choreography helpers
- `__tests__/styles.test.ts` — Vitest unit tests for delay buckets, 3D transforms & retrigger
- `__tests__/context.test.ts` — Vitest unit tests for `SceneContext` command buffer & hit-testing
