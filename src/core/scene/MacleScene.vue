<template>
  <view
    id="ms-root"
    class="ms-root"
    :class="{ 'ms-dense': count >= 64 }"
    :style="rootStyle"
    @touchstart="scene.onTouchStart"
    @touchmove="scene.onTouchMove"
    @touchend="scene.onTouchEnd"
    @touchcancel="scene.onTouchEnd"
  >
    <view class="ms-camera" :class="camShakeCls" :style="camStyle">
      <view id="ms-stage" class="ms-stage">
        <slot />
        <image v-if="svgSrc" class="ms-svg-layer" :src="svgSrc" mode="scaleToFill" />
        <view v-for="node in poolViews" :key="node.id" :id="'ms-n-' + node.id" class="ms-node" :class="node.slideCls" :style="node.style">
          <view class="ms-node-inner" :class="node.animCls" :style="node.innerStyle" @animationend="onAnimEnd(node.id)">
            <image class="ms-node-img" :class="node.imgCls" :src="node.imgSrc" mode="aspectFit" />
            <view class="ms-sprite" :class="node.spriteCls" :style="node.spriteStyle" />
            <text class="ms-node-text" :style="node.textStyle">{{ node.text }}</text>
          </view>
        </view>
        <view class="ms-shockwave" :class="waveCls" :style="waveStyle" />
      </view>
    </view>
    <view class="ms-flash" :class="flashCls" :style="flashStyle" />
    <view class="ms-debug" :class="{ 'ms-hidden': !debug }"><text class="ms-debug-txt">{{ debugText }}</text></view>
    <view class="ms-orbit-hit" :class="{ 'ms-hidden': mode !== 'orbit', 'ms-orbit-back': orbitLayer === 'back' }" @touchstart="scene.onOrbitStart" @touchmove="scene.onOrbitMove" @touchend="scene.onOrbitEnd" @touchcancel="scene.onOrbitEnd" />
    <view v-if="showTrail" id="ms-t-0" class="ms-trail" />
    <view v-if="showTrail" id="ms-t-1" class="ms-trail" />
    <view v-if="showTrail" id="ms-t-2" class="ms-trail" />
    <view v-if="showCursor" id="ms-cursor" class="ms-cursor" />
  </view>
</template>

<script module="scene" lang="wxs" src="./scene.wxs"></script>

<script setup lang="ts">
import { computed, getCurrentInstance, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'

function measureElement(
  selector: string,
  proxy: unknown,
  callback: (rect: SceneGridRect | null) => void
): void {
  try {
    const host = (globalThis as { ma?: { createSelectorQuery?: () => unknown }; uni?: { createSelectorQuery?: () => unknown } })
    const createQuery = host.ma?.createSelectorQuery ?? host.uni?.createSelectorQuery
    if (typeof createQuery !== 'function') {
      callback(null)
      return
    }
    const query = createQuery() as {
      in?: (ctx: unknown) => unknown
      select: (sel: string) => { boundingClientRect: (cb: (r: unknown) => void) => { exec: () => void } }
    }
    const scoped = (proxy && typeof query.in === 'function' ? query.in(proxy) : query) as typeof query
    scoped.select(selector).boundingClientRect((raw) => {
      const r = raw as Partial<SceneGridRect> | null
      if (!r || !r.width || !r.height) {
        callback(null)
        return
      }
      callback({ left: r.left ?? 0, top: r.top ?? 0, width: r.width, height: r.height })
    }).exec()
  } catch {
    callback(null)
  }
}
import { spawnBurst, spawnFloatingText } from './choreography'
import { SceneContext } from './context'
import { clampPoolSize, hitTestGrid } from './math'
import { applyAnimToSlot, applyNodeToSlot, buildCameraStyle, DEFAULT_ANIM_DURATIONS, makeEmptySlot, PARKED_STYLE, type PoolView } from './styles'
import type { SceneAnimation, SceneAnimEndPayload, SceneAnimPreset, SceneCameraState, SceneCommand, SceneGesturePayload, SceneGridRect, SceneHitResult, SceneInputMode, SceneNode, SceneNodeAnimEntry, SceneRawEvent, SceneTimelineStep } from './types'

export interface MacleSceneProps {
  poolSize?: number; rows?: number; cols?: number; showCursor?: boolean; showTrail?: boolean
  cellOnlyMove?: boolean; mode?: SceneInputMode; orbitLayer?: 'front' | 'back'; perspective?: number; debug?: boolean; svgSrc?: string; command?: SceneCommand | null
}

const EPHEMERAL = new Set<SceneAnimPreset>(['burst', 'floatUp', 'fadeOut'])
const props = withDefaults(defineProps<MacleSceneProps>(), {
  poolSize: 32, rows: 0, cols: 0, showCursor: true, showTrail: false, cellOnlyMove: true, mode: 'drag', orbitLayer: 'front', perspective: 950, debug: false, svgSrc: '', command: null
})
const emit = defineEmits<{ (e: 'gesture', payload: SceneGesturePayload): void; (e: 'animEnd', payload: SceneAnimEndPayload): void }>()

const instance = getCurrentInstance()
const count = computed(() => clampPoolSize(props.poolSize))
const rootStyle = computed(() => (props.mode === 'orbit' ? `perspective:${props.perspective}px` : ''))
const poolViews = shallowRef<PoolView[]>(Array.from({ length: count.value }, (_, id) => makeEmptySlot(id)))
const pending = new Map<number, { at: number; preset: SceneAnimPreset }>()

const camStyle = ref(''), camShakeCls = ref(''), flashCls = ref(''), flashStyle = ref(''), waveCls = ref(''), waveStyle = ref('')
const lastBatchCount = ref(0)
const seqTimers = new Set<ReturnType<typeof setTimeout>>()
const debugText = computed(() => {
  const active = poolViews.value.filter((p) => p.style !== PARKED_STYLE).length
  return `${active}/${count.value} nodes · last=${lastBatchCount.value}`
})
let camAlt = false, flashAlt = false, waveAlt = false
let flushTimer: ReturnType<typeof setTimeout> | null = null, fxTimer: ReturnType<typeof setTimeout> | null = null
let sceneCtx: SceneContext | null = null, ringCursor = 0, rootRect: SceneGridRect | null = null, lastRow = -1, lastCol = -1

function remeasure(after?: () => void): void {
  measureElement('#ms-root', instance?.proxy, (rect) => { if (rect) rootRect = rect; if (after) after() })
}
function clearPending(): void {
  if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null }
  if (fxTimer !== null) { clearTimeout(fxTimer); fxTimer = null }
  seqTimers.forEach((t) => clearTimeout(t)); seqTimers.clear()
  pending.clear()
}
function sequence(id: number, steps: readonly SceneTimelineStep[]): void {
  let offset = 0
  for (const step of steps) {
    if (step.waitMs) offset += Math.max(0, step.waitMs)
    if (!step.anim) continue
    const anim = step.anim, startAt = offset
    const t = setTimeout(() => { seqTimers.delete(t); animateNode(id, anim) }, startAt)
    seqTimers.add(t)
    offset += (anim.durationMs ?? DEFAULT_ANIM_DURATIONS[anim.preset]) + (anim.delayMs ?? 0)
  }
}
function scheduleFlush(): void {
  if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null }
  if (pending.size === 0) return
  let minAt = Infinity
  pending.forEach((v) => { if (v.at < minAt) minAt = v.at })
  flushTimer = setTimeout(() => { flushTimer = null; flushExpired() }, Math.max(0, minAt - Date.now()))
}
function flushExpired(forceIds?: readonly number[]): void {
  const now = Date.now(), finished: Array<{ id: number; preset: SceneAnimPreset }> = []
  if (forceIds) {
    for (const id of forceIds) { const info = pending.get(id); if (info) { pending.delete(id); finished.push({ id, preset: info.preset }) } }
  } else {
    pending.forEach((info, id) => { if (info.at <= now + 8) { pending.delete(id); finished.push({ id, preset: info.preset }) } })
  }
  if (finished.length > 0) {
    const next = poolViews.value.slice()
    for (const { id, preset } of finished) {
      const cur = next[id]
      if (cur) next[id] = EPHEMERAL.has(preset) ? makeEmptySlot(id) : { ...cur, animCls: '', slideCls: '' }
    }
    poolViews.value = next
    for (const item of finished) emit('animEnd', item)
  }
  scheduleFlush()
}
function onAnimEnd(id: number): void { flushExpired([id]) }
function queueAnim(id: number, anim: SceneAnimation): void {
  pending.set(id, { at: Date.now() + (anim.durationMs ?? DEFAULT_ANIM_DURATIONS[anim.preset]) + (anim.delayMs ?? 0) + 40, preset: anim.preset })
}

function setNode(node: SceneNode): void {
  if (node.id < 0 || node.id >= count.value) return
  const updated = applyNodeToSlot(poolViews.value[node.id] ?? makeEmptySlot(node.id), node)
  if (!updated) return
  const next = poolViews.value.slice(); next[node.id] = updated; poolViews.value = next
}
function setNodes(nodes: readonly SceneNode[]): void { applyBatch(nodes) }
function animateNode(id: number, anim: SceneAnimation): void {
  if (id < 0 || id >= count.value) return
  const next = poolViews.value.slice(); next[id] = applyAnimToSlot(next[id] ?? makeEmptySlot(id), anim); poolViews.value = next
  queueAnim(id, anim); scheduleFlush()
}
function applyBatch(nodes: readonly SceneNode[], anims?: readonly SceneNodeAnimEntry[]): void {
  const next = poolViews.value.slice(); let changed = false
  for (const node of nodes) {
    if (node.id < 0 || node.id >= count.value) continue
    const updated = applyNodeToSlot(next[node.id] ?? makeEmptySlot(node.id), node)
    if (updated) { next[node.id] = updated; changed = true }
  }
  if (anims && anims.length > 0) {
    for (const e of anims) {
      if (e.id < 0 || e.id >= count.value) continue
      next[e.id] = applyAnimToSlot(next[e.id] ?? makeEmptySlot(e.id), e.anim); queueAnim(e.id, e.anim); changed = true
    }
    scheduleFlush()
  }
  if (changed) { lastBatchCount.value = nodes.length + (anims?.length ?? 0); poolViews.value = next }
}
function emitBurst(cx: number, cy: number, burstCount: number, palette: readonly string[], radius = 44, size = 10): void {
  const cap = count.value, fxBase = cap >= 32 ? cap - 16 : 0, fxCap = cap - fxBase
  const safe = Math.min(Math.max(1, burstCount), fxCap)
  if (ringCursor + safe > fxCap) ringCursor = 0
  const res = spawnBurst(fxBase + ringCursor, safe, cx, cy, palette, radius, cap, size)
  ringCursor = (ringCursor + safe) % fxCap
  applyBatch(res.nodes, res.anims)
}
function emitPopup(x: number, y: number, text: string, color = '#16a34a', durationMs = 700): void {
  const cap = count.value, fxBase = cap >= 32 ? cap - 16 : 0, fxCap = cap - fxBase
  const id = fxBase + (ringCursor % fxCap); ringCursor = (ringCursor + 1) % fxCap
  const res = spawnFloatingText(id, x, y, text, color, durationMs)
  applyBatch([res.node], [{ id, anim: res.anim }])
}
function applyFrame(nodes: readonly SceneNode[], clearedIds?: readonly number[]): void {
  const next = poolViews.value.slice(); let changed = false
  if (clearedIds) {
    for (const id of clearedIds) {
      if (id < 0 || id >= count.value) continue
      pending.delete(id)
      if (next[id]?.style !== PARKED_STYLE || next[id]?.text || next[id]?.imgSrc) { next[id] = makeEmptySlot(id); changed = true }
    }
  }
  for (const node of nodes) {
    if (node.id < 0 || node.id >= count.value) continue
    const updated = applyNodeToSlot(next[node.id] ?? makeEmptySlot(node.id), node)
    if (updated) { next[node.id] = updated; changed = true }
  }
  if (changed) { lastBatchCount.value = nodes.length + (clearedIds?.length ?? 0); poolViews.value = next }
  scheduleFlush()
}
function getContext(): SceneContext {
  if (!sceneCtx) sceneCtx = new SceneContext(count.value, (nodes, cleared) => applyFrame(nodes, cleared))
  return sceneCtx
}
function hitTestNode(x: number, y: number): SceneHitResult | null { return sceneCtx ? sceneCtx.hitTest(x, y) : null }
function setCamera(cam: SceneCameraState): void { camStyle.value = buildCameraStyle(cam) }
function resetCamera(): void { camStyle.value = buildCameraStyle({ x: 0, y: 0, zoom: 1, durationMs: 260 }) }
function shakeCamera(intensity = 7, durationMs = 280): void {
  camAlt = !camAlt
  const base = camStyle.value.split(';--ms-')[0]
  camStyle.value = `${base};--ms-dx:${Math.round(intensity)}px;--ms-dur:${Math.round(durationMs)}ms`
  camShakeCls.value = camAlt ? 'ms-camera-shake' : 'ms-camera-shake-b'
  if (fxTimer !== null) clearTimeout(fxTimer)
  fxTimer = setTimeout(() => { camShakeCls.value = ''; fxTimer = null }, durationMs + 40)
}
function flashCamera(color = '#ffffff', durationMs = 220): void {
  flashAlt = !flashAlt
  flashStyle.value = `background:${color};--ms-dur:${Math.round(durationMs)}ms`
  flashCls.value = flashAlt ? 'go' : 'go-b'
}
function spawnShockwave(cx: number, cy: number, radius = 64, color = '#82c93c', durationMs = 460): void {
  waveAlt = !waveAlt
  const size = Math.round(radius * 2)
  waveStyle.value = `left:${Math.round(cx - radius)}px;top:${Math.round(cy - radius)}px;width:${size}px;height:${size}px;border-color:${color};--ms-dur:${Math.round(durationMs)}ms`
  waveCls.value = waveAlt ? 'go' : 'go-b'
}
function clearNode(id: number): void {
  if (id < 0 || id >= count.value) return; pending.delete(id)
  if (poolViews.value[id]?.style === PARKED_STYLE && !poolViews.value[id]?.text) return
  const next = poolViews.value.slice(); next[id] = makeEmptySlot(id); poolViews.value = next; scheduleFlush()
}
function clearPool(): void { clearPending(); ringCursor = 0; poolViews.value = Array.from({ length: count.value }, (_, id) => makeEmptySlot(id)) }
function dispatchRaw(payload: SceneRawEvent): void {
  if (payload.type === 'end') { lastRow = -1; lastCol = -1; emit('gesture', { type: 'end', x: -1, y: -1, row: -1, col: -1, changedCell: false }); return }
  const hasGrid = props.rows > 0 && props.cols > 0, cell = hasGrid ? hitTestGrid(payload.x, payload.y, rootRect, props.rows, props.cols) : null
  const row = cell ? cell.row : -1, col = cell ? cell.col : -1, changedCell = row !== lastRow || col !== lastCol
  if (payload.type === 'move' && props.cellOnlyMove && hasGrid && !changedCell) return
  if (payload.type === 'start' || changedCell) { lastRow = row; lastCol = col }
  emit('gesture', { type: payload.type, x: payload.x, y: payload.y, row, col, changedCell })
}
function onSceneEvent(payload: SceneRawEvent): void {
  if ((payload.type === 'start' || payload.type === 'tap') && props.rows > 0 && props.cols > 0 && !rootRect) { remeasure(() => dispatchRaw(payload)); return }
  dispatchRaw(payload)
}
function runCommand(cmd: SceneCommand): void {
  if (cmd.type === 'frame') applyFrame(cmd.nodes ?? [], cmd.clearedIds)
  else if (cmd.type === 'batch') applyBatch(cmd.nodes ?? [], cmd.anims)
  else if (cmd.type === 'burst') emitBurst(cmd.cx ?? 160, cmd.cy ?? 160, cmd.count ?? 8, cmd.palette ?? ['#82c93c'], cmd.radius, cmd.size)
  else if (cmd.type === 'popup') emitPopup(cmd.cx ?? 160, cmd.cy ?? 160, cmd.text ?? '', cmd.color, cmd.durationMs)
  else if (cmd.type === 'shockwave') spawnShockwave(cmd.cx ?? 160, cmd.cy ?? 160, cmd.radius, cmd.color, cmd.durationMs)
  else if (cmd.type === 'flash') flashCamera(cmd.color, cmd.durationMs)
  else if (cmd.type === 'shake') shakeCamera(cmd.intensity, cmd.durationMs)
  else if (cmd.type === 'sequence' && cmd.id !== undefined && cmd.steps) sequence(cmd.id, cmd.steps)
  else if (cmd.type === 'camera' && cmd.camera) setCamera(cmd.camera)
  else if (cmd.type === 'resetCamera') resetCamera()
  else if (cmd.type === 'clear') clearPool()
  else if (cmd.type === 'event' && cmd.event) onSceneEvent(cmd.event)
}
watch(count, (nextLen) => {
  if (poolViews.value.length >= nextLen) return
  const grown = poolViews.value.slice(); for (let i = grown.length; i < nextLen; i++) grown.push(makeEmptySlot(i)); poolViews.value = grown
})
watch(() => props.command, (cmd) => { if (cmd) runCommand(cmd) })
onMounted(() => { setTimeout(() => remeasure(), 150) })
onUnmounted(() => { clearPending() })
defineExpose({ onSceneEvent, remeasure, getContext, applyFrame, hitTestNode, setNode, setNodes, animateNode, applyBatch, sequence, emitBurst, emitPopup, setCamera, resetCamera, shakeCamera, flashCamera, spawnShockwave, clearNode, clearPool })
</script>

<style scoped lang="scss">@import './presets.scss';</style>
