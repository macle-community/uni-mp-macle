import type { SceneNode } from './types'

export type Mat2D = [number, number, number, number, number, number]

export class CssGradient {
  private stops: Array<{ offset: number; color: string }> = []
  constructor(private readonly kind: 'linear' | 'radial', private readonly args: number[]) {}

  addColorStop(offset: number, color: string): this {
    this.stops.push({ offset: Math.max(0, Math.min(1, offset)), color })
    return this
  }

  toCss(): string {
    const list = this.stops
      .slice()
      .sort((a, b) => a.offset - b.offset)
      .map((s) => `${s.color} ${Math.round(s.offset * 100)}%`)
      .join(', ')
    if (this.kind === 'linear') {
      const x0 = this.args[0] ?? 0
      const y0 = this.args[1] ?? 0
      const x1 = this.args[2] ?? 0
      const y1 = this.args[3] ?? 0
      const deg = Math.round(((Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI) + 90)
      return `linear-gradient(${deg}deg, ${list})`
    }
    return `radial-gradient(circle, ${list})`
  }
}

export function mulMat(a: Mat2D, b: Mat2D): Mat2D {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5]
  ]
}

export function resolveStyle(s: string | CssGradient): string {
  return s instanceof CssGradient ? s.toCss() : s
}

export function parseFontPx(font: string): number {
  const lower = font.toLowerCase()
  const idx = lower.indexOf('px')
  if (idx <= 0) return 14
  let start = idx
  while (start > 0) {
    const ch = lower.charCodeAt(start - 1)
    if ((ch >= 48 && ch <= 57) || ch === 46) start--
    else break
  }
  if (start === idx) return 14
  const n = Number(lower.slice(start, idx))
  return Number.isFinite(n) && n > 0 ? n : 14
}

export interface DrawState {
  matrix: Mat2D
  alpha: number
  fillStyle: string | CssGradient
  strokeStyle: string | CssGradient
  lineWidth: number
  shadowBlur: number
  shadowColor: string
  shadowOffsetX: number
  shadowOffsetY: number
  font: string
  clipDepth: number
}

export interface CanvasFlushPayload {
  nodes: SceneNode[]
  clearedIds: number[]
  svgDataUri: string
}

export type CanvasFlushHandler = (payload: CanvasFlushPayload) => void

export function cloneState(s: DrawState): DrawState {
  return { ...s, matrix: [...s.matrix] as Mat2D }
}
