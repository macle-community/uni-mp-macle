import { describe, expect, it } from 'vitest'
import { spawnBurst, spawnFloatingText, spawnTrail, staggerWave } from '../choreography'

describe('MacleScene choreography helpers', () => {
  it('spawnBurst creates evenly distributed particles clamped to poolSize', () => {
    const res = spawnBurst(10, 8, 100, 100, ['#82c93c', '#f5c63d'], 40, 14, 10, 500)
    expect(res.nodes).toHaveLength(4)
    expect(res.anims).toHaveLength(4)
    expect(res.nodes.map((n) => n.id)).toEqual([10, 11, 12, 13])
    expect(res.nodes[0]).toMatchObject({ shape: 'circle', x: 95, y: 95, color: '#82c93c' })
    expect(res.anims[0].anim).toMatchObject({ preset: 'burst', dx: 40, dy: 0, durationMs: 500 })
    expect(res.anims[1].anim).toMatchObject({ preset: 'burst', dx: 0, dy: 40 })
  })

  it('spawnBurst returns empty arrays when out of pool bounds or empty palette', () => {
    expect(spawnBurst(32, 4, 0, 0, ['#fff'], 20, 32).nodes).toEqual([])
    expect(spawnBurst(0, 0, 0, 0, ['#fff'], 20, 32).nodes).toEqual([])
    expect(spawnBurst(0, 4, 0, 0, [], 20, 32).nodes).toEqual([])
  })

  it('spawnTrail scales and fades points toward the head', () => {
    const pts = [
      { x: 10, y: 10 },
      { x: 20, y: 20 },
      { x: 30, y: 30 }
    ]
    const nodes = spawnTrail(0, pts, '#3b82f6', 12, 10)
    expect(nodes).toHaveLength(3)
    expect(nodes[0].width).toBeLessThan(nodes[2].width)
    expect(nodes[0].opacity!).toBeLessThan(nodes[2].opacity!)
    expect(nodes[2].opacity).toBeCloseTo(0.9)
  })

  it('spawnTrail keeps most recent points when pool capacity is smaller', () => {
    const pts = [
      { x: 1, y: 1 },
      { x: 2, y: 2 },
      { x: 3, y: 3 },
      { x: 4, y: 4 }
    ]
    const nodes = spawnTrail(8, pts, '#10b981', 10, 10)
    expect(nodes).toHaveLength(2)
    expect(nodes.map((n) => n.id)).toEqual([8, 9])
    expect(nodes[1].x).toBe(4 - 5)
  })

  it('spawnFloatingText centers text box and configures floatUp animation', () => {
    const { node, anim } = spawnFloatingText(5, 120, 80, '+100', '#16a34a', 650, 80, 24)
    expect(node).toMatchObject({ id: 5, x: 80, y: 68, width: 80, height: 24, text: '+100', textColor: '#16a34a' })
    expect(anim).toMatchObject({ preset: 'floatUp', durationMs: 650, dy: -44 })
  })

  it('staggerWave assigns incrementing delayMs across ids', () => {
    const entries = staggerWave([0, 2, 5], 'pop', 50, { durationMs: 300, scale: 1.2 })
    expect(entries).toEqual([
      { id: 0, anim: { preset: 'pop', delayMs: 0, durationMs: 300, scale: 1.2 } },
      { id: 2, anim: { preset: 'pop', delayMs: 50, durationMs: 300, scale: 1.2 } },
      { id: 5, anim: { preset: 'pop', delayMs: 100, durationMs: 300, scale: 1.2 } }
    ])
  })
})
