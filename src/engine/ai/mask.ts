import type { CutPoint } from '@shared/ai'

/** Helpers for turning network outputs into steady masks. Masks are greyscale, row by row, 0..255. */

export interface Gray {
  w: number
  h: number
  d: Uint8Array
}

const INSIDE = 128

/** Distance of every inside pixel to the nearest outside pixel (city block, two passes); the picture's border counts as inside. */
export function insideDepth(m: Gray): Uint16Array {
  const { w, h, d } = m
  const far = w + h
  const out = new Uint16Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x
      out[i] = d[i] < INSIDE ? 0 : Math.min(far, x > 0 ? out[i - 1] + 1 : far, y > 0 ? out[i - w] + 1 : far)
    }
  for (let y = h - 1; y >= 0; y--)
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x
      if (x < w - 1) out[i] = Math.min(out[i], out[i + 1] + 1)
      if (y < h - 1) out[i] = Math.min(out[i], out[i + w] + 1)
    }
  return out
}

/** Up to `n` points deep inside the mask and apart from each other, as fractions: where to "click" on the next frame. */
export function corePoints(m: Gray, n: number): CutPoint[] {
  const depth = insideDepth(m)
  const out: { x: number; y: number }[] = []
  let deepest = 0
  for (let k = 0; k < n; k++) {
    let best = -1
    let score = 0
    for (let i = 0; i < depth.length; i++) {
      // Points close to the edge may slip off the object when it moves.
      if (depth[i] === 0 || depth[i] < deepest * 0.3) continue
      const x = i % m.w
      const y = (i / m.w) | 0
      // Prefer depth, then distance from the points already chosen.
      let near = Infinity
      for (const p of out) near = Math.min(near, Math.abs(p.x - x) + Math.abs(p.y - y))
      const s = out.length === 0 ? depth[i] : Math.min(depth[i] * 2, near)
      if (s > score) {
        score = s
        best = i
      }
    }
    if (best < 0) break
    if (k === 0) deepest = depth[best]
    out.push({ x: best % m.w, y: (best / m.w) | 0 })
  }
  return out.map((p) => ({ x: (p.x + 0.5) / m.w, y: (p.y + 0.5) / m.h, keep: true }))
}

/** Intersection over union. */
export function overlap(a: Gray, b: Gray): number {
  let both = 0
  let any = 0
  for (let i = 0; i < a.d.length; i++) {
    const p = a.d[i] >= INSIDE
    const q = b.d[i] >= INSIDE
    if (p && q) both++
    if (p || q) any++
  }
  return any === 0 ? 0 : both / any
}

export interface Blob {
  x: number
  y: number
  w: number
  h: number
  /** Share of the picture. */
  area: number
}

/** Weighted centre and extent of a mask, as fractions. Null when it is empty. */
export function blobOf(m: Gray, cut = INSIDE): Blob | null {
  let sum = 0
  let sx = 0
  let sy = 0
  let count = 0
  const cols = new Float64Array(m.w)
  const rows = new Float64Array(m.h)
  for (let y = 0, i = 0; y < m.h; y++)
    for (let x = 0; x < m.w; x++, i++) {
      const v = m.d[i]
      if (v < cut) continue
      count++
      sum += v
      sx += v * x
      sy += v * y
      cols[x] += v
      rows[y] += v
    }
  if (count === 0) return null
  // Extent without stray specks: where 2 % of the weight lies outside on each side.
  const span = (a: Float64Array): [number, number] => {
    let acc = 0
    let lo = 0
    while (lo < a.length - 1 && (acc += a[lo]) < sum * 0.02) lo++
    acc = 0
    let hi = a.length - 1
    while (hi > lo && (acc += a[hi]) < sum * 0.02) hi--
    return [lo, hi + 1]
  }
  const [x0, x1] = span(cols)
  const [y0, y1] = span(rows)
  return { x: (sx / sum + 0.5) / m.w, y: (sy / sum + 0.5) / m.h, w: (x1 - x0) / m.w, h: (y1 - y0) / m.h, area: count / (m.w * m.h) }
}

/**
 * Removes single-frame flicker: where the frames before and after agree but
 * the one between differs, it takes their average. Returns the new middle.
 */
export function deflicker(before: Uint8Array, now: Uint8Array, after: Uint8Array): Uint8Array {
  const out = now.slice()
  for (let i = 0; i < now.length; i++) {
    const a = before[i]
    const b = after[i]
    if (Math.abs(a - b) <= 26 && Math.abs(now[i] - a) > 26 && Math.abs(now[i] - b) > 26) out[i] = (a + b) >> 1
  }
  return out
}

/** Bilinear resize of a part of a float picture that is `sw` wide. */
export function resample(src: ArrayLike<number>, sw: number, part: { x: number; y: number; w: number; h: number }, w: number, h: number, put: (i: number, v: number) => void): void {
  const maxX = Math.ceil(part.x + part.w) - 1
  const maxY = Math.ceil(part.y + part.h) - 1
  for (let y = 0; y < h; y++) {
    const fy = Math.max(part.y, Math.min(maxY, part.y + ((y + 0.5) * part.h) / h - 0.5))
    const y0 = Math.floor(fy)
    const y1 = Math.min(maxY, y0 + 1)
    const ty = fy - y0
    for (let x = 0; x < w; x++) {
      const fx = Math.max(part.x, Math.min(maxX, part.x + ((x + 0.5) * part.w) / w - 0.5))
      const x0 = Math.floor(fx)
      const x1 = Math.min(maxX, x0 + 1)
      const tx = fx - x0
      const a = src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx
      const b = src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx
      put(y * w + x, a * (1 - ty) + b * ty)
    }
  }
}

/** 'at|x,y,1;x,y,0' – how a clip stores what the user clicked. */
export const formatCut = (at: number, points: readonly CutPoint[]): string => `${at.toFixed(4)}|${points.map((p) => `${p.x.toFixed(4)},${p.y.toFixed(4)},${p.keep ? 1 : 0}`).join(';')}`

export function parseCut(s: string): { at: number; points: CutPoint[] } | null {
  const [at, list] = s.split('|')
  if (!list) return null
  const points = list
    .split(';')
    .map((p) => p.split(',').map(Number))
    .filter((p) => p.length === 3 && p.every(Number.isFinite))
    .map(([x, y, k]) => ({ x, y, keep: k === 1 }))
  return points.some((p) => p.keep) && Number.isFinite(Number(at)) ? { at: Number(at), points } : null
}
