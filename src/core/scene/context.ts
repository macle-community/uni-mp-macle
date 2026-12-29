import { computeSegment } from './math'
import type { SceneDrawOpts, SceneHitResult, SceneNode, SceneSpriteOpts } from './types'

export type SceneCommitHandler = (nodes: readonly SceneNode[], clearedIds: readonly number[]) => void

/**
 * Pure-TS Canvas-2D-like command buffer over a fixed pool of SceneNode slots.
 * Stages draw* calls and flushes them in a single commit() callback.
 */
export class SceneContext {
  private readonly poolSize: number
  private readonly onCommit: SceneCommitHandler
  private readonly committed = new Map<number, SceneNode>()
  private readonly staged = new Map<number, SceneNode>()
  private readonly cleared = new Set<number>()
  private autoClear = false

  constructor(poolSize: number, onCommit: SceneCommitHandler) {
    this.poolSize = Math.max(1, Math.floor(poolSize))
    this.onCommit = onCommit
  }

  private isValidId(id: number): boolean {
    return id >= 0 && id < this.poolSize && Number.isInteger(id)
  }

  private stage(node: SceneNode): this {
    if (!this.isValidId(node.id)) return this
    this.cleared.delete(node.id)
    this.staged.set(node.id, node)
    return this
  }

  beginFrame(autoClearUnused = false): this {
    this.staged.clear()
    this.cleared.clear()
    this.autoClear = autoClearUnused
    return this
  }

  drawRect(id: number, x: number, y: number, width: number, height: number, opts: SceneDrawOpts = {}): this {
    return this.stage({
      id,
      shape: 'rect',
      x,
      y,
      width,
      height,
      ...opts
    })
  }

  drawCircle(id: number, cx: number, cy: number, radius: number, opts: SceneDrawOpts = {}): this {
    const size = Math.max(0, radius * 2)
    return this.stage({
      id,
      shape: 'circle',
      x: cx - radius,
      y: cy - radius,
      width: size,
      height: size,
      anchor: 'top-left',
      ...opts
    })
  }

  drawLine(
    id: number,
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    lineWidth = 4,
    color = '#82c93c',
    opts: SceneDrawOpts = {}
  ): this {
    const seg = computeSegment(x1, y1, x2, y2)
    return this.stage({
      id,
      shape: 'line',
      x: seg.midX - seg.length / 2,
      y: seg.midY - lineWidth / 2,
      width: seg.length,
      height: lineWidth,
      rotation: seg.angleDeg,
      radius: `${Math.round(lineWidth / 2)}px`,
      color,
      anchor: 'top-left',
      ...opts
    })
  }

  drawPolyline(
    startId: number,
    points: ReadonlyArray<{ x: number; y: number }>,
    lineWidth = 4,
    color = '#82c93c',
    opts: SceneDrawOpts = {}
  ): number {
    let nextId = Math.max(0, Math.floor(startId))
    for (let i = 0; i < points.length - 1; i++) {
      if (nextId >= this.poolSize) break
      const a = points[i]
      const b = points[i + 1]
      if (!a || !b) continue
      this.drawLine(nextId, a.x, a.y, b.x, b.y, lineWidth, color, opts)
      nextId += 1
    }
    return nextId
  }

  drawImage(id: number, src: string, x: number, y: number, width: number, height: number, opts: SceneDrawOpts = {}): this {
    return this.stage({
      id,
      shape: 'image',
      x,
      y,
      width,
      height,
      color: 'transparent',
      ...opts,
      src
    })
  }

  drawSprite(
    id: number,
    sprite: SceneSpriteOpts,
    x: number,
    y: number,
    frameWidth: number,
    frameHeight: number,
    opts: SceneDrawOpts = {}
  ): this {
    return this.stage({
      id,
      shape: 'sprite',
      x,
      y,
      width: frameWidth,
      height: frameHeight,
      color: 'transparent',
      ...opts,
      sprite
    })
  }

  drawText(
    id: number,
    text: string,
    x: number,
    y: number,
    opts: SceneDrawOpts & { width?: number; height?: number } = {}
  ): this {
    const width = opts.width ?? Math.max(40, text.length * 10)
    const height = opts.height ?? 24
    return this.stage({
      id,
      shape: 'rect',
      x,
      y,
      width,
      height,
      color: 'transparent',
      textColor: '#18181b',
      anchor: 'center',
      ...opts,
      text
    })
  }

  clearRect(id: number): this {
    if (!this.isValidId(id)) return this
    this.staged.delete(id)
    this.cleared.add(id)
    return this
  }

  clear(): this {
    this.staged.clear()
    this.cleared.clear()
    for (const id of this.committed.keys()) {
      this.cleared.add(id)
    }
    return this
  }

  commit(): { nodes: SceneNode[]; clearedIds: number[] } {
    if (this.autoClear) {
      for (const id of this.committed.keys()) {
        if (!this.staged.has(id)) this.cleared.add(id)
      }
    }
    const nodes = Array.from(this.staged.values())
    const clearedIds = Array.from(this.cleared.values())

    for (const id of clearedIds) this.committed.delete(id)
    for (const node of nodes) this.committed.set(node.id, node)

    this.staged.clear()
    this.cleared.clear()
    this.autoClear = false

    if (nodes.length > 0 || clearedIds.length > 0) {
      this.onCommit(nodes, clearedIds)
    }
    return { nodes, clearedIds }
  }

  hitTest(x: number, y: number): SceneHitResult | null {
    const list = Array.from(this.committed.values())
    list.sort((a, b) => (b.zIndex ?? 2) - (a.zIndex ?? 2) || b.id - a.id)
    for (const n of list) {
      const left = n.anchor === 'center' ? n.x - n.width / 2 : n.x
      const top = n.anchor === 'center' ? n.y - n.height / 2 : n.y
      if (x >= left && x <= left + n.width && y >= top && y <= top + n.height) {
        return { nodeId: n.id, localX: x - left, localY: y - top }
      }
    }
    return null
  }
}
