import { cloneState, CssGradient, mulMat, parseFontPx, resolveStyle, type CanvasFlushHandler, type CanvasFlushPayload, type DrawState, type Mat2D } from './canvas2dMath'
import { SvgLayer } from './svgLayer'
import type { SceneNode, SceneSpriteOpts } from './types'

export { CssGradient, type CanvasFlushHandler, type CanvasFlushPayload, type Mat2D }

/**
 * Pure-TS Canvas 2D subset adapter targeting MacleScene's retained node pool
 * plus an optional SVG <image> layer for bezier paths, polygons, and clipPaths.
 *
 * Intentionally out of scope on Macle DSL (no native framebuffer):
 * - getImageData / putImageData / pixel shaders
 * - globalCompositeOperation (blend modes)
 * - 1,000+ dynamic immediate-mode strokes per frame
 */
export class Canvas2DAdapter {
  private readonly poolSize: number
  private readonly width: number
  private readonly height: number
  private readonly onFlush: CanvasFlushHandler
  private readonly svg = new SvgLayer()
  private readonly stack: DrawState[] = []
  private state: DrawState
  private nodes: SceneNode[] = []
  private prevCount = 0
  private slot = 0
  private pathParts: string[] = []

  constructor(width: number, height: number, poolSize: number, onFlush: CanvasFlushHandler) {
    this.width = width
    this.height = height
    this.poolSize = Math.max(1, Math.floor(poolSize))
    this.onFlush = onFlush
    this.state = {
      matrix: [1, 0, 0, 1, 0, 0],
      alpha: 1,
      fillStyle: '#82c93c',
      strokeStyle: '#18181b',
      lineWidth: 2,
      shadowBlur: 0,
      shadowColor: 'transparent',
      shadowOffsetX: 0,
      shadowOffsetY: 0,
      font: '14px sans-serif',
      clipDepth: 0
    }
  }

  get globalAlpha(): number { return this.state.alpha }
  set globalAlpha(v: number) { this.state.alpha = Math.max(0, Math.min(1, v)) }

  get fillStyle(): string | CssGradient { return this.state.fillStyle }
  set fillStyle(v: string | CssGradient) { this.state.fillStyle = v }

  get strokeStyle(): string | CssGradient { return this.state.strokeStyle }
  set strokeStyle(v: string | CssGradient) { this.state.strokeStyle = v }

  get lineWidth(): number { return this.state.lineWidth }
  set lineWidth(v: number) { this.state.lineWidth = Math.max(0, v) }

  get shadowBlur(): number { return this.state.shadowBlur }
  set shadowBlur(v: number) { this.state.shadowBlur = Math.max(0, v) }

  get shadowColor(): string { return this.state.shadowColor }
  set shadowColor(v: string) { this.state.shadowColor = v }

  get shadowOffsetX(): number { return this.state.shadowOffsetX }
  set shadowOffsetX(v: number) { this.state.shadowOffsetX = v }

  get shadowOffsetY(): number { return this.state.shadowOffsetY }
  set shadowOffsetY(v: number) { this.state.shadowOffsetY = v }

  get font(): string { return this.state.font }
  set font(v: string) { this.state.font = v }

  createLinearGradient(x0: number, y0: number, x1: number, y1: number): CssGradient {
    return new CssGradient('linear', [x0, y0, x1, y1])
  }

  createRadialGradient(x0: number, y0: number, r0: number, x1: number, y1: number, r1: number): CssGradient {
    return new CssGradient('radial', [x0, y0, r0, x1, y1, r1])
  }

  save(): this {
    this.stack.push(cloneState(this.state))
    return this
  }

  restore(): this {
    const prev = this.stack.pop()
    if (!prev) return this
    while (this.state.clipDepth > prev.clipDepth) {
      this.svg.endClip()
      this.state.clipDepth -= 1
    }
    this.state = prev
    return this
  }

  translate(x: number, y: number): this {
    this.state.matrix = mulMat(this.state.matrix, [1, 0, 0, 1, x, y])
    return this
  }

  scale(sx: number, sy: number): this {
    this.state.matrix = mulMat(this.state.matrix, [sx, 0, 0, sy, 0, 0])
    return this
  }

  rotate(rad: number): this {
    const c = Math.cos(rad), s = Math.sin(rad)
    this.state.matrix = mulMat(this.state.matrix, [c, s, -s, c, 0, 0])
    return this
  }

  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): this {
    this.state.matrix = [a, b, c, d, e, f]
    return this
  }

  resetTransform(): this {
    this.state.matrix = [1, 0, 0, 1, 0, 0]
    return this
  }

  private isIdentityLinear(): boolean {
    const m = this.state.matrix
    return m[0] === 1 && m[1] === 0 && m[2] === 0 && m[3] === 1
  }

  private buildShadow(): string | undefined {
    if (this.state.shadowBlur <= 0 && this.state.shadowOffsetX === 0 && this.state.shadowOffsetY === 0) return undefined
    if (!this.state.shadowColor || this.state.shadowColor === 'transparent') return undefined
    return `${Math.round(this.state.shadowOffsetX)}px ${Math.round(this.state.shadowOffsetY)}px ${Math.round(this.state.shadowBlur)}px ${this.state.shadowColor}`
  }

  private pushNode(partial: Omit<SceneNode, 'id'>): void {
    if (this.slot >= this.poolSize) return
    const id = this.slot++
    const m = this.state.matrix
    const node: SceneNode = { id, opacity: this.state.alpha, shadow: this.buildShadow(), ...partial }
    if (!this.isIdentityLinear()) {
      node.matrix = `matrix(${m[0].toFixed(3)},${m[1].toFixed(3)},${m[2].toFixed(3)},${m[3].toFixed(3)},0,0)`
    }
    this.nodes.push(node)
  }

  private applyPt(x: number, y: number): [number, number] {
    const m = this.state.matrix
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
  }

  fillRect(x: number, y: number, width: number, height: number): this {
    const [tx, ty] = this.applyPt(x, y)
    this.pushNode({ shape: 'rect', x: tx, y: ty, width, height, color: resolveStyle(this.state.fillStyle) })
    return this
  }

  strokeRect(x: number, y: number, width: number, height: number): this {
    const [tx, ty] = this.applyPt(x, y)
    this.pushNode({
      shape: 'rect', x: tx, y: ty, width, height, color: 'transparent',
      strokeColor: resolveStyle(this.state.strokeStyle), strokeWidth: this.state.lineWidth
    })
    return this
  }

  drawImage(src: string, x: number, y: number, width: number, height: number): this {
    const [tx, ty] = this.applyPt(x, y)
    this.pushNode({ shape: 'image', src, x: tx, y: ty, width, height, color: 'transparent' })
    return this
  }

  drawSprite(sprite: SceneSpriteOpts, x: number, y: number, width: number, height: number): this {
    const [tx, ty] = this.applyPt(x, y)
    this.pushNode({ shape: 'sprite', sprite, x: tx, y: ty, width, height, color: 'transparent' })
    return this
  }

  fillText(text: string, x: number, y: number): this {
    const [tx, ty] = this.applyPt(x, y)
    const width = Math.max(24, Math.ceil(this.measureText(text).width) + 8)
    const height = Math.max(18, Math.round(parseFontPx(this.state.font) * 1.4))
    this.pushNode({ shape: 'rect', x: tx, y: ty, width, height, color: 'transparent', text, textColor: resolveStyle(this.state.fillStyle), anchor: 'center' })
    return this
  }

  measureText(text: string): { width: number } {
    const px = parseFontPx(this.state.font)
    let em = 0
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      const ch = text[i] ?? ''
      if (code > 0x2e80) em += 1
      else if ('ilI.,:!|\' '.includes(ch)) em += 0.34
      else if ('mwMW'.includes(ch)) em += 0.85
      else em += 0.58
    }
    return { width: em * px }
  }

  clearRect(): this {
    this.nodes = []
    this.slot = 0
    this.svg.begin()
    return this
  }

  beginPath(): this {
    this.pathParts = []
    return this
  }

  moveTo(x: number, y: number): this {
    const [tx, ty] = this.applyPt(x, y)
    this.pathParts.push(`M${tx.toFixed(1)} ${ty.toFixed(1)}`)
    return this
  }

  lineTo(x: number, y: number): this {
    const [tx, ty] = this.applyPt(x, y)
    this.pathParts.push(`L${tx.toFixed(1)} ${ty.toFixed(1)}`)
    return this
  }

  quadraticCurveTo(cpx: number, cpy: number, x: number, y: number): this {
    const [cx, cy] = this.applyPt(cpx, cpy)
    const [tx, ty] = this.applyPt(x, y)
    this.pathParts.push(`Q${cx.toFixed(1)} ${cy.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`)
    return this
  }

  bezierCurveTo(cp1x: number, cp1y: number, cp2x: number, cp2y: number, x: number, y: number): this {
    const [x1, y1] = this.applyPt(cp1x, cp1y)
    const [x2, y2] = this.applyPt(cp2x, cp2y)
    const [tx, ty] = this.applyPt(x, y)
    this.pathParts.push(`C${x1.toFixed(1)} ${y1.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)}`)
    return this
  }

  closePath(): this {
    this.pathParts.push('Z')
    return this
  }

  arc(x: number, y: number, r: number): this {
    const [tx, ty] = this.applyPt(x, y)
    const rr = r.toFixed(1)
    this.pathParts.push(`M${(tx - r).toFixed(1)} ${ty.toFixed(1)}A${rr} ${rr} 0 1 0 ${(tx + r).toFixed(1)} ${ty.toFixed(1)}A${rr} ${rr} 0 1 0 ${(tx - r).toFixed(1)} ${ty.toFixed(1)}Z`)
    return this
  }

  clip(): this {
    if (this.pathParts.length === 0) return this
    this.svg.clipPath(this.pathParts.join(''))
    this.state.clipDepth += 1
    return this
  }

  stroke(): this {
    if (this.pathParts.length === 0) return this
    const stroke = resolveStyle(this.state.strokeStyle)
    this.svg.drawPath(this.pathParts.join(''), { stroke, strokeWidth: this.state.lineWidth, opacity: this.state.alpha, lineCap: 'round', lineJoin: 'round' })
    return this
  }

  fill(): this {
    if (this.pathParts.length === 0) return this
    const fill = resolveStyle(this.state.fillStyle)
    this.svg.drawPath(this.pathParts.join(''), { fill: fill.includes('gradient') ? '#82c93c' : fill, opacity: this.state.alpha })
    return this
  }

  toSvgDataUri(): string {
    return this.svg.toDataUri(this.width, this.height)
  }

  draw(): CanvasFlushPayload {
    const clearedIds: number[] = []
    for (let i = this.slot; i < this.prevCount; i++) clearedIds.push(i)
    const payload: CanvasFlushPayload = {
      nodes: this.nodes.slice(),
      clearedIds,
      svgDataUri: this.svg.toDataUri(this.width, this.height)
    }
    this.prevCount = this.slot
    this.nodes = []
    this.slot = 0
    this.svg.begin()
    this.state.clipDepth = 0
    this.onFlush(payload)
    return payload
  }
}

export function createScene2DContext(
  width: number,
  height: number,
  poolSize: number,
  onFlush: CanvasFlushHandler
): Canvas2DAdapter {
  return new Canvas2DAdapter(width, height, poolSize, onFlush)
}
