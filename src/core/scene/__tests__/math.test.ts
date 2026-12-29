import { describe, expect, it } from 'vitest'
import { clamp, clampPoolSize, computeSegment, hitTestGrid, movedEnough } from '../math'

describe('MacleScene math', () => {
  it('maps grid coordinates accurately and rejects out-of-bounds', () => {
    const rect = { left: 10, top: 20, width: 200, height: 200 }
    expect(hitTestGrid(10, 20, rect, 4, 4)).toEqual({ row: 0, col: 0 })
    expect(hitTestGrid(209, 219, rect, 4, 4)).toEqual({ row: 3, col: 3 })
    expect(hitTestGrid(9, 20, rect, 4, 4)).toBeNull()
  })

  it('clamps values and pool size', () => {
    expect(clamp(-1, 0, 5)).toBe(0)
    expect(clampPoolSize(undefined)).toBe(32)
    expect(clampPoolSize(500)).toBe(128)
  })

  it('computes segment midpoint, length, and angle', () => {
    const seg = computeSegment(0, 0, 3, 4)
    expect(seg.length).toBeCloseTo(5)
    expect(seg.midX).toBeCloseTo(1.5)
    expect(seg.midY).toBeCloseTo(2)
    expect(seg.angleDeg).toBeCloseTo(53.13, 1)
  })

  it('checks distance threshold', () => {
    expect(movedEnough(0, 0, 5, 5, 10)).toBe(false)
    expect(movedEnough(0, 0, 6, 8, 10)).toBe(true)
  })
})
