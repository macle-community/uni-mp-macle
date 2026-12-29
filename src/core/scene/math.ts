import type { SceneCell, SceneGridRect, SceneSegmentStyle } from './types'

export const DEFAULT_POOL_SIZE = 32
export const MAX_POOL_SIZE = 128

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min
  if (value > max) return max
  return value
}

export function clampPoolSize(size?: number): number {
  if (typeof size !== 'number' || !Number.isFinite(size)) return DEFAULT_POOL_SIZE
  return clamp(Math.round(size), 1, MAX_POOL_SIZE)
}

export function hitTestGrid(
  x: number,
  y: number,
  rect: SceneGridRect | null,
  rows: number,
  cols: number
): SceneCell | null {
  if (!rect || rect.width <= 0 || rect.height <= 0 || rows <= 0 || cols <= 0) return null
  const col = Math.floor(((x - rect.left) / rect.width) * cols)
  const row = Math.floor(((y - rect.top) / rect.height) * rows)
  if (row < 0 || row >= rows || col < 0 || col >= cols) return null
  return { row, col }
}

export function computeSegment(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): SceneSegmentStyle {
  const dx = x2 - x1
  const dy = y2 - y1
  return {
    midX: (x1 + x2) / 2,
    midY: (y1 + y2) / 2,
    length: Math.sqrt(dx * dx + dy * dy),
    angleDeg: (Math.atan2(dy, dx) * 180) / Math.PI
  }
}

export function movedEnough(x1: number, y1: number, x2: number, y2: number, minStep = 10): boolean {
  const dx = x2 - x1
  const dy = y2 - y1
  return dx * dx + dy * dy >= minStep * minStep
}
