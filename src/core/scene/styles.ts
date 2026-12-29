import type { SceneAnimation, SceneAnimPreset, SceneCameraState, SceneNode } from './types'

export interface PoolView {
  id: number
  style: string
  innerStyle: string
  slideCls: string
  animCls: string
  text: string
  textStyle: string
  imgSrc: string
  imgCls: string
  spriteStyle: string
  spriteCls: string
  alt: boolean
}

export const PARKED_STYLE = 'opacity:0;transform:translate3d(-9999px,-9999px,0)'
export const DELAY_BUCKET_STEP_MS = 35
export const DELAY_BUCKET_MAX = 23

export const DEFAULT_ANIM_DURATIONS: Record<SceneAnimPreset, number> = {
  pop: 280,
  pulse: 360,
  shake: 340,
  recoil: 240,
  floatUp: 700,
  burst: 480,
  flip: 420,
  slideTo: 260,
  arcTo: 420,
  bounce: 460,
  spring: 380,
  spin: 520,
  fadeIn: 240,
  fadeOut: 240
}

export function buildCameraStyle(cam: SceneCameraState): string {
  const x = Math.round(cam.x ?? 0)
  const y = Math.round(cam.y ?? 0)
  const zoom = cam.zoom ?? 1
  const rx = cam.rx ? ` rotateX(${Math.round(cam.rx)}deg)` : ''
  const ry = cam.ry ? ` rotateY(${Math.round(cam.ry)}deg)` : ''
  const rz = cam.rz ? ` rotateZ(${Math.round(cam.rz)}deg)` : ''
  const dur = cam.durationMs !== undefined ? `;transition:transform ${Math.max(0, Math.round(cam.durationMs))}ms cubic-bezier(0.22,1,0.36,1)` : ''
  return `transform:translate3d(${x}px,${y}px,0) scale(${zoom})${rx}${ry}${rz}${dur}`
}

export function makeEmptySlot(id: number): PoolView {
  return {
    id,
    style: PARKED_STYLE,
    innerStyle: '',
    slideCls: '',
    animCls: '',
    text: '',
    textStyle: '',
    imgSrc: '',
    imgCls: 'ms-hidden',
    spriteStyle: '',
    spriteCls: 'ms-hidden',
    alt: false
  }
}

export function buildSpriteStyle(node: SceneNode): string {
  const sp = node.sprite
  if (!sp || !sp.sheetUrl || sp.frames <= 0) return ''
  const fps = sp.fps && sp.fps > 0 ? sp.fps : 12
  const durMs = Math.max(100, Math.round((sp.frames / fps) * 1000))
  const totalW = Math.round(node.width * sp.frames)
  const h = Math.round(node.height)
  const iter = sp.loop === false ? '1' : 'infinite'
  return `background-image:url(${sp.sheetUrl});background-size:${totalW}px ${h}px;--ms-sheet-w:-${totalW}px;animation:msSpritePlay ${durMs}ms steps(${sp.frames}) ${iter}`
}

export function delayToBucketClass(delayMs?: number): string {
  if (!delayMs || delayMs <= 0) return ''
  const idx = Math.min(DELAY_BUCKET_MAX, Math.round(delayMs / DELAY_BUCKET_STEP_MS))
  return `ms-d${idx}`
}

export function buildOuterStyle(node: SceneNode): string {
  const x = node.anchor === 'center' ? node.x - node.width / 2 : node.x
  const y = node.anchor === 'center' ? node.y - node.height / 2 : node.y
  const z = node.z ? Math.round(node.z) : 0
  const opacity = node.opacity === undefined ? 1 : node.opacity
  if (node.matrix) {
    return `width:${Math.round(node.width)}px;height:${Math.round(node.height)}px;opacity:${opacity};z-index:${node.zIndex ?? 2};transform:translate3d(${Math.round(x)}px,${Math.round(y)}px,${z}px) ${node.matrix}`
  }
  const rx = node.rx ? ` rotateX(${Math.round(node.rx)}deg)` : ''
  const ry = node.ry ? ` rotateY(${Math.round(node.ry)}deg)` : ''
  const rz = node.rotation ? ` rotate(${Math.round(node.rotation)}deg)` : ''
  return `width:${Math.round(node.width)}px;height:${Math.round(node.height)}px;opacity:${opacity};z-index:${node.zIndex ?? 2};transform:translate3d(${Math.round(x)}px,${Math.round(y)}px,${z}px)${rx}${ry}${rz}`
}

export function buildInnerStyle(node: SceneNode): string {
  const radius = node.shape === 'circle' ? '50%' : node.radius || '0'
  const bg = node.shape === 'image' || node.shape === 'sprite' ? 'transparent' : node.color || '#82c93c'
  const stroke =
    node.strokeWidth && node.strokeWidth > 0
      ? `;border:${Math.round(node.strokeWidth)}px solid ${node.strokeColor || '#18181b'}`
      : ''
  const shadow = node.shadow ? `;box-shadow:${node.shadow}` : ''
  return `border-radius:${radius};background:${bg}${stroke}${shadow}`
}

export function buildAnimVars(anim: SceneAnimation): string {
  const parts: string[] = []
  if (anim.durationMs !== undefined && anim.durationMs !== DEFAULT_ANIM_DURATIONS[anim.preset]) {
    parts.push(`--ms-dur:${anim.durationMs}ms`)
  }
  if (anim.dx !== undefined) parts.push(`--ms-dx:${Math.round(anim.dx)}px`)
  if (anim.dy !== undefined) parts.push(`--ms-dy:${Math.round(anim.dy)}px`)
  if (anim.scale !== undefined) parts.push(`--ms-sc:${anim.scale}`)
  if (anim.rotation !== undefined) parts.push(`--ms-rot:${Math.round(anim.rotation)}deg`)
  return parts.join(';')
}

export function applyNodeToSlot(cur: PoolView, node: SceneNode): PoolView | null {
  const style = buildOuterStyle(node)
  const innerStyle = buildInnerStyle(node)
  const text = node.text ?? ''
  const textStyle = node.textColor ? `color:${node.textColor}` : ''
  const imgSrc = node.shape === 'image' ? node.src ?? '' : ''
  const imgCls = imgSrc ? '' : 'ms-hidden'
  const spriteStyle = node.shape === 'sprite' ? buildSpriteStyle(node) : ''
  const spriteCls = spriteStyle ? '' : 'ms-hidden'
  if (
    cur.style === style &&
    cur.innerStyle === innerStyle &&
    cur.text === text &&
    cur.textStyle === textStyle &&
    cur.imgSrc === imgSrc &&
    cur.imgCls === imgCls &&
    cur.spriteStyle === spriteStyle &&
    cur.spriteCls === spriteCls
  ) {
    return null
  }
  return { ...cur, style, innerStyle, text, textStyle, imgSrc, imgCls, spriteStyle, spriteCls }
}

export function applyAnimToSlot(cur: PoolView, anim: SceneAnimation): PoolView {
  const vars = buildAnimVars(anim)
  const delayCls = delayToBucketClass(anim.delayMs)
  if (anim.preset === 'slideTo') {
    const outerBase = cur.style.split(';--ms-')[0] ?? ''
    return {
      ...cur,
      slideCls: delayCls ? `ms-slide ${delayCls}` : 'ms-slide',
      style: vars ? `${outerBase};${vars}` : outerBase,
      animCls: ''
    }
  }
  const nextAlt = !cur.alt
  const animName = nextAlt ? `ms-anim-${anim.preset}-b` : `ms-anim-${anim.preset}`
  const baseBg = cur.innerStyle.split(';--ms-')[0] ?? ''
  let innerStyle = baseBg
  if (vars) innerStyle = baseBg ? `${baseBg};${vars}` : vars
  return {
    ...cur,
    alt: nextAlt,
    slideCls: '',
    animCls: delayCls ? `${animName} ${delayCls}` : animName,
    innerStyle
  }
}
