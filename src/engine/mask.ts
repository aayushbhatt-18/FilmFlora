import type { Clip } from '@shared/project'
import { getNum, getStr } from './properties'

/**
 * Clip masks. Every shape becomes one closed outline (a polygon with at most
 * MAX_MASK_POINTS corners), which the compositor turns into a soft edge with
 * a distance function and the player draws as the editable outline.
 */

export const MAX_MASK_POINTS = 128

/** A pen point: position and the two curve handles (offsets from it), all as fractions of the mask box. */
export interface PenPoint {
  x: number
  y: number
  ix: number
  iy: number
  ox: number
  oy: number
}

export type Pt = [number, number]

export function parsePen(value: string): PenPoint[] {
  return value
    .split(';')
    .map((p) => p.split(',').map(Number))
    .filter((p) => p.length === 6 && p.every(Number.isFinite))
    .map(([x, y, ix, iy, ox, oy]) => ({ x, y, ix, iy, ox, oy }))
}
const r4 = (v: number) => Number(v.toFixed(4))
export const formatPen = (pts: readonly PenPoint[]): string => pts.map((p) => [p.x, p.y, p.ix, p.iy, p.ox, p.oy].map(r4).join(',')).join(';')

/** The closed curve through pen points, flattened. Coordinates are fractions (0..1) of the mask box. */
export function flattenPen(pts: readonly PenPoint[], max = MAX_MASK_POINTS): Pt[] {
  if (pts.length < 2) return pts.map((p) => [p.x, p.y])
  const curved = pts.filter((p, i) => {
    const q = pts[(i + 1) % pts.length]
    return p.ox || p.oy || q.ix || q.iy
  }).length
  // Straight sides need one point; the rest of the budget goes to the curved ones.
  const steps = curved ? Math.max(2, Math.min(24, Math.floor((max - (pts.length - curved)) / curved))) : 1
  const out: Pt[] = []
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length]
    out.push([p.x, p.y])
    if (!(p.ox || p.oy || q.ix || q.iy)) return
    const [x1, y1, x2, y2] = [p.x + p.ox, p.y + p.oy, q.x + q.ix, q.y + q.iy]
    for (let k = 1; k < steps; k++) {
      const t = k / steps
      const u = 1 - t
      out.push([u * u * u * p.x + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * q.x, u * u * u * p.y + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * q.y])
    }
  })
  return out.slice(0, max)
}

/** Unit outlines (−0.5..0.5 box, y down). */
function unitShape(clip: Clip, shape: string, aspect: number): Pt[] {
  switch (shape) {
    case 'ellipse':
      return Array.from({ length: 96 }, (_, i) => {
        const a = (i / 96) * Math.PI * 2
        return [Math.cos(a) / 2, Math.sin(a) / 2]
      })
    case 'star':
      return Array.from({ length: 10 }, (_, i) => {
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2
        const r = i % 2 ? 0.2 : 0.5
        return [Math.cos(a) * r, Math.sin(a) * r]
      })
    case 'heart':
      return Array.from({ length: 80 }, (_, i) => {
        const a = (i / 80) * Math.PI * 2
        const y = 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)
        // The curve spans x ±16 and y −17…12: centre and scale it into the unit box.
        return [(16 * Math.pow(Math.sin(a), 3)) / 32, -(y + 2.5) / 29]
      })
    case 'pen':
      return flattenPen(parsePen(getStr(clip, 'maskPath'))).map(([x, y]) => [x - 0.5, y - 0.5])
    default: {
      const round = Math.min(1, Math.max(0, getNum(clip, 'maskRound') / 100)) / 2
      if (round <= 0.001) return [[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]]
      // Equal radii on screen whatever the box's proportions.
      const rx = aspect >= 1 ? round / aspect : round
      const ry = aspect >= 1 ? round : round * aspect
      const out: Pt[] = []
      const corners: [number, number, number][] = [[0.5 - rx, 0.5 - ry, 0], [-0.5 + rx, 0.5 - ry, 1], [-0.5 + rx, -0.5 + ry, 2], [0.5 - rx, -0.5 + ry, 3]]
      for (const [cx, cy, q] of corners)
        for (let k = 0; k <= 12; k++) {
          const a = ((q + k / 12) * Math.PI) / 2
          out.push([cx + Math.cos(a) * rx, cy + Math.sin(a) * ry])
        }
      return out
    }
  }
}

export interface MaskBox {
  /** Centre, size (picture pixels, from the picture's centre) and rotation (radians). */
  cx: number
  cy: number
  w: number
  h: number
  rot: number
}

/** The mask's box on a picture of w×h pixels. Pass the animated clip for its state at a time. */
export function maskBox(clip: Clip, w: number, h: number): MaskBox {
  return {
    cx: (getNum(clip, 'maskX') / 100) * w,
    cy: (getNum(clip, 'maskY') / 100) * h,
    w: Math.max(0.01, getNum(clip, 'maskW') / 100) * w,
    h: Math.max(0.01, getNum(clip, 'maskH') / 100) * h,
    rot: (getNum(clip, 'maskRot') * Math.PI) / 180
  }
}

/** The mask outline in picture pixels from the picture's centre; null when the clip has no (finished) mask. */
export function maskOutline(clip: Clip, w: number, h: number): Pt[] | null {
  const shape = getStr(clip, 'maskShape')
  if (shape === 'none') return null
  const b = maskBox(clip, w, h)
  const unit = unitShape(clip, shape, b.w / b.h)
  if (unit.length < 3) return null
  const cos = Math.cos(b.rot)
  const sin = Math.sin(b.rot)
  return unit.map(([x, y]) => [b.cx + x * b.w * cos - y * b.h * sin, b.cy + x * b.w * sin + y * b.h * cos])
}

/** Width of the soft edge in picture pixels. */
export const maskFeather = (clip: Clip, w: number, h: number): number => (getNum(clip, 'maskFeather') / 100) * Math.min(w, h) * 0.5

/** Signed distance to a closed polygon (negative inside); the same maths as the shader, for tests and hit testing. */
export function polygonDistance(pts: readonly Pt[], x: number, y: number): number {
  let d = Infinity
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [ax, ay] = pts[i]
    const [bx, by] = pts[j]
    const ex = bx - ax
    const ey = by - ay
    const wx = x - ax
    const wy = y - ay
    const t = Math.min(1, Math.max(0, (wx * ex + wy * ey) / Math.max(1e-12, ex * ex + ey * ey)))
    d = Math.min(d, Math.hypot(wx - ex * t, wy - ey * t))
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
  }
  return inside ? -d : d
}
