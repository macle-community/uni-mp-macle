import { describe, expect, it, vi } from 'vitest'
import { SceneContext } from '../context'

describe('SceneContext (Canvas 2D command buffer)', () => {
  it('batches rect, circle, line, image, and text into one commit', () => {
    const onCommit = vi.fn()
    const ctx = new SceneContext(16, onCommit)

    ctx
      .beginFrame()
      .drawRect(0, 10, 20, 80, 40, { color: '#3b82f6', strokeColor: '#fff', strokeWidth: 2 })
      .drawCircle(1, 100, 100, 20, { color: '#82c93c' })
      .drawLine(2, 0, 0, 30, 40, 4, '#f59e0b')
      .drawImage(3, '/static/games/ludo.png', 50, 50, 40, 40)
      .drawText(4, '+100', 80, 30, { textColor: '#16a34a' })
      .commit()

    expect(onCommit).toHaveBeenCalledTimes(1)
    const [nodes, cleared] = onCommit.mock.calls[0]
    expect(nodes).toHaveLength(5)
    expect(cleared).toEqual([])
    expect(nodes[1]).toMatchObject({ shape: 'circle', x: 80, y: 80, width: 40, height: 40 })
    expect(nodes[2]).toMatchObject({ shape: 'line', width: 50, height: 4 })
    expect(nodes[3]).toMatchObject({ shape: 'image', src: '/static/games/ludo.png' })
    expect(nodes[4]).toMatchObject({ text: '+100', anchor: 'center' })
  })

  it('draws polyline segments and returns next free slot id', () => {
    const onCommit = vi.fn()
    const ctx = new SceneContext(10, onCommit)
    const nextId = ctx.drawPolyline(2, [
      { x: 0, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 }
    ])
    expect(nextId).toBe(4)
    const { nodes } = ctx.commit()
    expect(nodes.map((n) => n.id)).toEqual([2, 3])
  })

  it('supports autoClearUnused on beginFrame(true) and explicit clear()', () => {
    const onCommit = vi.fn()
    const ctx = new SceneContext(8, onCommit)
    ctx.beginFrame().drawRect(0, 0, 0, 10, 10).drawRect(1, 20, 20, 10, 10).commit()

    const second = ctx.beginFrame(true).drawRect(0, 5, 5, 10, 10).commit()
    expect(second.clearedIds).toEqual([1])

    const third = ctx.clear().commit()
    expect(third.clearedIds).toEqual([0])
  })

  it('hitTests top-most committed node with center anchor support', () => {
    const ctx = new SceneContext(8, () => {})
    ctx
      .drawRect(0, 0, 0, 100, 100, { zIndex: 1 })
      .drawRect(1, 50, 50, 40, 40, { zIndex: 5, anchor: 'center' })
      .commit()

    expect(ctx.hitTest(55, 55)).toEqual({ nodeId: 1, localX: 25, localY: 25 })
    expect(ctx.hitTest(10, 10)).toEqual({ nodeId: 0, localX: 10, localY: 10 })
    expect(ctx.hitTest(200, 200)).toBeNull()
  })

  it('draws CSS steps() sprite-sheet nodes', () => {
    const ctx = new SceneContext(4, () => {})
    const { nodes } = ctx
      .beginFrame()
      .drawSprite(0, { sheetUrl: '/static/fx/boom.png', frames: 6, fps: 12, loop: false }, 10, 20, 48, 48)
      .commit()
    expect(nodes[0]).toMatchObject({
      id: 0,
      shape: 'sprite',
      width: 48,
      height: 48,
      sprite: { sheetUrl: '/static/fx/boom.png', frames: 6, fps: 12, loop: false }
    })
  })
})
