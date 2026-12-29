import { describe, expect, it } from 'vitest'
import { createScene2DContext } from '../canvas2dAdapter'
import { SvgLayer } from '../svgLayer'

describe('SvgLayer', () => {
  it('builds SVG paths, clipPaths, and UTF-8 data URIs', () => {
    const svg = new SvgLayer()
    svg.clipPath('M0 0L100 0L100 100Z')
    svg.drawPath('M10 10C30 90 70 10 90 90', { stroke: '#82c93c', strokeWidth: 4, opacity: 0.8 })
    svg.endClip()
    const raw = svg.toSvg(320, 320)
    expect(raw).toContain('<clipPath id="ms-c-0">')
    expect(raw).toContain('stroke="#82c93c"')
    expect(raw).toContain('opacity="0.8"')
    const uri = svg.toDataUri(320, 320)
    expect(uri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
  })

  it('painter-sorts low-poly 3D faces back-to-front via drawMesh', () => {
    const svg = new SvgLayer()
    svg.drawMesh([
      { z: 10, fill: '#ef4444', points: [[0, 0], [10, 0], [5, 10]] },
      { z: -5, fill: '#38bdf8', points: [[2, 2], [12, 2], [7, 12]], stroke: '#0f172a', strokeWidth: 1 }
    ])
    const raw = svg.toSvg(100, 100)
    expect(raw.indexOf('#38bdf8')).toBeLessThan(raw.indexOf('#ef4444'))
    expect(raw).toContain('<polygon points="2.0,2.0 12.0,2.0 7.0,12.0"')
  })

  it('supports optional SVG <mask> cutouts and soft alpha reveals', () => {
    const svg = new SvgLayer()
    const id = svg.beginMask([{ d: 'M20 20L60 20L60 60L20 60Z', fill: '#000000', opacity: 0.7 }], 100, 100, '#ffffff')
    svg.drawPath('M0 0L100 0L100 100L0 100Z', { fill: '#0f172a' })
    svg.endMask()
    const raw = svg.toSvg(100, 100)
    expect(id).toBe('ms-m-0')
    expect(raw).toContain('<mask id="ms-m-0">')
    expect(raw).toContain('mask="url(#ms-m-0)"')
    expect(raw).toContain('opacity="0.7"')
    expect(raw).toContain('</g>')
  })
})

describe('Canvas2DAdapter', () => {
  it('supports save/restore stack, auto slot IDs, globalAlpha, gradients, and box-shadow', () => {
    let last: ReturnType<ReturnType<typeof createScene2DContext>['draw']> | null = null
    const ctx = createScene2DContext(320, 320, 32, (p) => { last = p })
    const grad = ctx.createLinearGradient(0, 0, 100, 0).addColorStop(0, '#38bdf8').addColorStop(1, '#2563eb')
    ctx.save()
    ctx.globalAlpha = 0.5
    ctx.fillStyle = grad
    ctx.shadowBlur = 12
    ctx.shadowColor = '#000'
    ctx.shadowOffsetY = 4
    ctx.translate(10, 20)
    ctx.fillRect(5, 5, 80, 40)
    ctx.restore()
    ctx.fillRect(0, 0, 20, 20)
    const out = ctx.draw()
    expect(last).not.toBeNull()
    expect(out.nodes).toHaveLength(2)
    expect(out.nodes[0].id).toBe(0)
    expect(out.nodes[0].x).toBe(15)
    expect(out.nodes[0].y).toBe(25)
    expect(out.nodes[0].opacity).toBe(0.5)
    expect(out.nodes[0].color).toContain('linear-gradient(')
    expect(out.nodes[0].shadow).toBe('0px 4px 12px #000')
    expect(out.nodes[1].id).toBe(1)
    expect(out.nodes[1].opacity).toBe(1)
    expect(out.nodes[1].shadow).toBeUndefined()
  })

  it('clears unused tail slots and exports SVG data URI for bezier + clip', () => {
    const ctx = createScene2DContext(320, 320, 16, () => {})
    ctx.fillRect(0, 0, 10, 10).fillRect(10, 10, 10, 10).draw()
    const out2 = ctx.fillRect(0, 0, 10, 10).draw()
    expect(out2.clearedIds).toEqual([1])

    ctx.save()
    ctx.beginPath().arc(100, 100, 40).clip()
    ctx.beginPath().moveTo(60, 100).bezierCurveTo(80, 40, 120, 160, 140, 100)
    ctx.strokeStyle = '#82c93c'
    ctx.lineWidth = 6
    ctx.stroke()
    ctx.restore()
    const out3 = ctx.draw()
    expect(out3.svgDataUri.startsWith('data:image/svg+xml;charset=utf-8,')).toBe(true)
    expect(decodeURIComponent(out3.svgDataUri)).toContain('<clipPath')
  })

  it('estimates text widths via measureText heuristic', () => {
    const ctx = createScene2DContext(320, 320, 8, () => {})
    ctx.font = '20px sans-serif'
    expect(ctx.measureText('iii').width).toBeLessThan(ctx.measureText('WWW').width)
    expect(ctx.measureText('中文').width).toBe(40)
  })

  it('stages pre-rendered 3D sprite turntables via drawSprite', () => {
    const ctx = createScene2DContext(320, 320, 8, () => {})
    ctx.drawSprite({ sheetUrl: '/static/coin.png', frames: 8, fps: 12, loop: true }, 40, 50, 64, 64)
    const out = ctx.draw()
    expect(out.nodes).toHaveLength(1)
    expect(out.nodes[0].shape).toBe('sprite')
    expect(out.nodes[0].sprite?.frames).toBe(8)
  })
})
