import type { SceneAnimation, SceneAnimPreset, SceneNode, SceneNodeAnimEntry } from './types'

export interface BurstResult {
  nodes: SceneNode[]
  anims: SceneNodeAnimEntry[]
}

export interface FloatingTextResult {
  node: SceneNode
  anim: SceneAnimation
}

export function spawnBurst(
  startId: number,
  count: number,
  cx: number,
  cy: number,
  palette: readonly string[],
  radius: number,
  poolSize: number,
  size = 10,
  durationMs = 480
): BurstResult {
  const nodes: SceneNode[] = []
  const anims: SceneNodeAnimEntry[] = []
  if (count <= 0 || poolSize <= 0 || startId >= poolSize || palette.length === 0) {
    return { nodes, anims }
  }
  const safeStart = Math.max(0, Math.floor(startId))
  const safeCount = Math.min(Math.floor(count), poolSize - safeStart)
  const half = size / 2

  for (let i = 0; i < safeCount; i++) {
    const id = safeStart + i
    const angle = (Math.PI * 2 * i) / safeCount
    const dx = Math.round(Math.cos(angle) * radius)
    const dy = Math.round(Math.sin(angle) * radius)
    const color = palette[i % palette.length]
    nodes.push({
      id,
      shape: 'circle',
      x: cx - half,
      y: cy - half,
      width: size,
      height: size,
      color,
      opacity: 1,
      zIndex: 25
    })
    anims.push({
      id,
      anim: {
        preset: 'burst',
        durationMs,
        dx,
        dy,
        scale: 0.25
      }
    })
  }
  return { nodes, anims }
}

export function spawnTrail(
  startId: number,
  points: ReadonlyArray<{ x: number; y: number }>,
  color: string,
  size: number,
  poolSize: number
): SceneNode[] {
  const nodes: SceneNode[] = []
  if (points.length === 0 || poolSize <= 0 || startId >= poolSize) return nodes
  const safeStart = Math.max(0, Math.floor(startId))
  const maxCount = Math.min(points.length, poolSize - safeStart)
  const sliceStart = points.length - maxCount

  for (let i = 0; i < maxCount; i++) {
    const pt = points[sliceStart + i]
    if (!pt) continue
    const ratio = maxCount === 1 ? 1 : (i + 1) / maxCount
    const scaled = Math.max(2, Math.round(size * (0.4 + 0.6 * ratio)))
    nodes.push({
      id: safeStart + i,
      shape: 'circle',
      x: pt.x - scaled / 2,
      y: pt.y - scaled / 2,
      width: scaled,
      height: scaled,
      color,
      opacity: Number((0.18 + 0.72 * ratio).toFixed(2)),
      zIndex: 10
    })
  }
  return nodes
}

export function spawnFloatingText(
  id: number,
  x: number,
  y: number,
  text: string,
  color = '#16a34a',
  durationMs = 700,
  width = 88,
  height = 28
): FloatingTextResult {
  return {
    node: {
      id,
      shape: 'rect',
      x: x - width / 2,
      y: y - height / 2,
      width,
      height,
      color: 'transparent',
      text,
      textColor: color,
      zIndex: 35
    },
    anim: {
      preset: 'floatUp',
      durationMs,
      dx: 0,
      dy: -44,
      scale: 1.08
    }
  }
}

export function staggerWave(
  ids: readonly number[],
  preset: SceneAnimPreset,
  stepMs = 45,
  baseAnim: Omit<SceneAnimation, 'preset' | 'delayMs'> = {}
): SceneNodeAnimEntry[] {
  const safeStep = Math.max(0, stepMs)
  return ids.map((id, idx) => ({
    id,
    anim: {
      ...baseAnim,
      preset,
      delayMs: idx * safeStep
    }
  }))
}
