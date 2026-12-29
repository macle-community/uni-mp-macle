export interface SvgPathOpts {
  fill?: string
  stroke?: string
  strokeWidth?: number
  opacity?: number
  lineCap?: 'butt' | 'round' | 'square'
  lineJoin?: 'miter' | 'round' | 'bevel'
}

export interface SvgMeshFace extends SvgPathOpts {
  points: ReadonlyArray<readonly [number, number]>
  z: number
}

function escapeAttr(val: string): string {
  return val.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/**
 * Pure-TS vector command buffer that renders arbitrary paths, bezier curves,
 * polygons, and clipPaths into a single SVG string or data URI for Macle <image>.
 */
export interface SvgMaskShape {
  d: string
  fill?: string
  opacity?: number
}

export class SvgLayer {
  private elements: string[] = []
  private defs: string[] = []
  private clipSeq = 0
  private maskSeq = 0
  private openGroups = 0

  begin(): this {
    this.elements = []
    this.defs = []
    this.clipSeq = 0
    this.maskSeq = 0
    this.openGroups = 0
    return this
  }

  get count(): number {
    return this.elements.length
  }

  clipPath(d: string): string {
    const id = `ms-c-${this.clipSeq++}`
    this.defs.push(`<clipPath id="${id}"><path d="${escapeAttr(d)}"/></clipPath>`)
    this.elements.push(`<g clip-path="url(#${id})">`)
    this.openGroups += 1
    return id
  }

  endClip(): this {
    if (this.openGroups > 0) {
      this.elements.push('</g>')
      this.openGroups -= 1
    }
    return this
  }

  /**
   * Opens an SVG <mask> group for soft-alpha reveals or destination-out-style cutouts.
   * Use baseFill='#ffffff' with '#000000' shapes to punch holes, or baseFill='#000000'
   * with '#ffffff' shapes for spotlight reveals.
   */
  beginMask(shapes: readonly SvgMaskShape[], width: number, height: number, baseFill = '#ffffff'): string {
    const id = `ms-m-${this.maskSeq++}`
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    const body = shapes.map((s) => {
      const op = s.opacity !== undefined && s.opacity < 1 ? ` opacity="${Math.max(0, Math.round(s.opacity * 1000) / 1000)}"` : ''
      return `<path d="${escapeAttr(s.d)}" fill="${escapeAttr(s.fill ?? '#000000')}"${op}/>`
    }).join('')
    this.defs.push(`<mask id="${id}"><rect x="0" y="0" width="${w}" height="${h}" fill="${escapeAttr(baseFill)}"/>${body}</mask>`)
    this.elements.push(`<g mask="url(#${id})">`)
    this.openGroups += 1
    return id
  }

  endMask(): this {
    return this.endClip()
  }

  drawPath(d: string, opts: SvgPathOpts = {}): this {
    const attrs: string[] = [`d="${escapeAttr(d)}"`]
    attrs.push(`fill="${escapeAttr(opts.fill ?? 'none')}"`)
    if (opts.stroke && opts.stroke !== 'none') {
      attrs.push(`stroke="${escapeAttr(opts.stroke)}"`)
      attrs.push(`stroke-width="${opts.strokeWidth ?? 2}"`)
      if (opts.lineCap) attrs.push(`stroke-linecap="${opts.lineCap}"`)
      if (opts.lineJoin) attrs.push(`stroke-linejoin="${opts.lineJoin}"`)
    }
    if (opts.opacity !== undefined && opts.opacity < 1) {
      attrs.push(`opacity="${Math.max(0, Math.round(opts.opacity * 1000) / 1000)}"`)
    }
    this.elements.push(`<path ${attrs.join(' ')}/>`)
    return this
  }

  drawPolygon(points: ReadonlyArray<readonly [number, number]>, opts: SvgPathOpts = {}): this {
    if (points.length < 3) return this
    const pts = points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ')
    const attrs: string[] = [`points="${pts}"`, `fill="${escapeAttr(opts.fill ?? '#82c93c')}"`]
    if (opts.stroke && opts.stroke !== 'none') {
      attrs.push(`stroke="${escapeAttr(opts.stroke)}"`, `stroke-width="${opts.strokeWidth ?? 1.5}"`)
      if (opts.lineJoin) attrs.push(`stroke-linejoin="${opts.lineJoin}"`)
    }
    if (opts.opacity !== undefined && opts.opacity < 1) {
      attrs.push(`opacity="${Math.max(0, Math.round(opts.opacity * 1000) / 1000)}"`)
    }
    this.elements.push(`<polygon ${attrs.join(' ')}/>`)
    return this
  }

  /** Painter-sorts low-poly 2.5D/3D faces back-to-front (smallest z first) into SVG polygons. */
  drawMesh(faces: readonly SvgMeshFace[]): this {
    const sorted = faces.slice().sort((a, b) => a.z - b.z)
    for (const face of sorted) this.drawPolygon(face.points, face)
    return this
  }

  toSvg(width: number, height: number): string {
    const body = this.elements.join('') + '</g>'.repeat(this.openGroups)
    const defsBlock = this.defs.length > 0 ? `<defs>${this.defs.join('')}</defs>` : ''
    const w = Math.max(1, Math.round(width))
    const h = Math.max(1, Math.round(height))
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${defsBlock}${body}</svg>`
  }

  toDataUri(width: number, height: number): string {
    if (this.elements.length === 0) return ''
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(this.toSvg(width, height))}`
  }
}
