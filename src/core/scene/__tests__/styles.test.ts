import { describe, expect, it } from 'vitest'
import { applyAnimToSlot, buildCameraStyle, buildOuterStyle, buildSpriteStyle, DEFAULT_ANIM_DURATIONS, delayToBucketClass, makeEmptySlot } from '../styles'

describe('MacleScene style & bucket helpers', () => {
  it('maps animation delays to compact ms-d0..ms-d23 bucket classes', () => {
    expect(delayToBucketClass(0)).toBe('')
    expect(delayToBucketClass(35)).toBe('ms-d1')
    expect(delayToBucketClass(140)).toBe('ms-d4')
    expect(delayToBucketClass(5000)).toBe('ms-d23')
  })

  it('builds 3D transforms when rx, ry, or z are provided', () => {
    const s = buildOuterStyle({ id: 0, shape: 'rect', x: 10, y: 20, z: 30, rx: 15, ry: -25, rotation: 45, width: 40, height: 40 })
    expect(s).toContain('transform:translate3d(10px,20px,30px) rotateX(15deg) rotateY(-25deg) rotate(45deg)')
  })

  it('alternates twin animation classes on back-to-back calls for instant retrigger', () => {
    const slot = makeEmptySlot(0)
    const first = applyAnimToSlot(slot, { preset: 'shake', delayMs: 70 })
    const second = applyAnimToSlot(first, { preset: 'shake', delayMs: 70 })
    expect(first.animCls).toBe('ms-anim-shake-b ms-d2')
    expect(second.animCls).toBe('ms-anim-shake ms-d2')
    expect(first.innerStyle).not.toContain('--ms-delay')
  })

  it('builds camera transforms with optional transition duration and new presets', () => {
    const style = buildCameraStyle({ x: 12, y: -8, zoom: 1.5, rx: 10, ry: -5, rz: 3, durationMs: 300 })
    expect(style).toBe('transform:translate3d(12px,-8px,0) scale(1.5) rotateX(10deg) rotateY(-5deg) rotateZ(3deg);transition:transform 300ms cubic-bezier(0.22,1,0.36,1)')
    expect(DEFAULT_ANIM_DURATIONS.arcTo).toBe(420)
    expect(DEFAULT_ANIM_DURATIONS.bounce).toBe(460)
    expect(DEFAULT_ANIM_DURATIONS.spring).toBe(380)
    expect(DEFAULT_ANIM_DURATIONS.spin).toBe(520)
    expect(DEFAULT_ANIM_DURATIONS.fadeIn).toBe(240)
    expect(DEFAULT_ANIM_DURATIONS.fadeOut).toBe(240)
  })

  it('builds CSS steps() sprite-sheet animation style with 0 JS frame loops', () => {
    const css = buildSpriteStyle({
      id: 0,
      shape: 'sprite',
      x: 0,
      y: 0,
      width: 50,
      height: 50,
      sprite: { sheetUrl: '/static/fx/fire.png', frames: 4, fps: 10, loop: true }
    })
    expect(css).toContain('background-image:url(/static/fx/fire.png)')
    expect(css).toContain('background-size:200px 50px')
    expect(css).toContain('--ms-sheet-w:-200px')
    expect(css).toContain('animation:msSpritePlay 400ms steps(4) infinite')
  })
})
