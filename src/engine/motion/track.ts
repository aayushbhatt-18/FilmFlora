/**
 * Motion estimation on small greyscale frames: feature picking, pyramid block
 * matching and a robust fit of "moved + rotated + scaled". Used for camera
 * motion (stabilization) and for following an object (motion tracking).
 * Pure TypeScript, so it runs in a worker and is tested without video.
 */

export interface Frame {
  w: number
  h: number
  d: Uint8Array
}

/** How picture content moved: rotated by `rot` and scaled by `scale` about the origin (px, py), then shifted. */
export interface Motion {
  dx: number
  dy: number
  rot: number
  scale: number
}
export const STILL: Motion = { dx: 0, dy: 0, rot: 0, scale: 1 }

export interface Box {
  x: number
  y: number
  w: number
  h: number
}

const LEVELS = 4

function half(f: Frame): Frame {
  const w = f.w >> 1
  const h = f.h >> 1
  const d = new Uint8Array(w * h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * 2 * f.w + x * 2
      d[y * w + x] = (f.d[i] + f.d[i + 1] + f.d[i + f.w] + f.d[i + f.w + 1] + 2) >> 2
    }
  return { w, h, d }
}

export function pyramid(f: Frame): Frame[] {
  const out = [f]
  while (out.length < LEVELS && out[out.length - 1].w >= 48 && out[out.length - 1].h >= 32) out.push(half(out[out.length - 1]))
  return out
}

/** Well-textured points spread over `box`: the most corner-like pixel of each grid cell. */
export function pickPoints(f: Frame, box: Box, count: number): [number, number][] {
  const M = 5
  const x0 = Math.max(M, Math.floor(box.x))
  const y0 = Math.max(M, Math.floor(box.y))
  const x1 = Math.min(f.w - M, Math.ceil(box.x + box.w))
  const y1 = Math.min(f.h - M, Math.ceil(box.y + box.h))
  if (x1 - x0 < 4 || y1 - y0 < 4) return []
  const cell = Math.max(3, Math.sqrt(((x1 - x0) * (y1 - y0)) / count))
  const found: { x: number; y: number; s: number }[] = []
  for (let cy = y0; cy < y1; cy += cell)
    for (let cx = x0; cx < x1; cx += cell) {
      let best = 0
      let bx = 0
      let by = 0
      for (let y = Math.floor(cy); y < Math.min(y1, cy + cell); y += 2)
        for (let x = Math.floor(cx); x < Math.min(x1, cx + cell); x += 2) {
          let xx = 0
          let yy = 0
          let xy = 0
          for (let j = -2; j <= 2; j += 2)
            for (let i = -2; i <= 2; i += 2) {
              const p = (y + j) * f.w + x + i
              const gx = f.d[p + 1] - f.d[p - 1]
              const gy = f.d[p + f.w] - f.d[p - f.w]
              xx += gx * gx
              yy += gy * gy
              xy += gx * gy
            }
          // Smaller eigenvalue: high only where there is detail in both directions.
          const s = (xx + yy) / 2 - Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy)
          if (s > best) {
            best = s
            bx = x
            by = y
          }
        }
      if (best > 60) found.push({ x: bx, y: by, s: best })
    }
  return found.sort((a, b) => b.s - a.s).slice(0, count).map((p) => [p.x, p.y])
}

const R = 4 // patch radius

/** Sum of absolute differences of two patches; large when one leaves the picture. */
function sad(a: Frame, ax: number, ay: number, b: Frame, bx: number, by: number, stop: number): number {
  if (bx < R || by < R || bx >= b.w - R || by >= b.h - R || ax < R || ay < R || ax >= a.w - R || ay >= a.h - R) return Infinity
  let s = 0
  for (let j = -R; j <= R; j++) {
    const pa = (ay + j) * a.w + ax
    const pb = (by + j) * b.w + bx
    for (let i = -R; i <= R; i++) s += Math.abs(a.d[pa + i] - b.d[pb + i])
    if (s >= stop) return s
  }
  return s
}

export interface Match {
  x: number
  y: number
  /** Where it went. */
  u: number
  v: number
  /** Mean difference per pixel of the patches. */
  err: number
}

/** Finds each point of `a` in `b`, coarse to fine. */
export function matchPoints(a: Frame[], b: Frame[], points: readonly (readonly [number, number])[]): Match[] {
  const out: Match[] = []
  const top = Math.min(a.length, b.length) - 1
  for (const [x, y] of points) {
    let dx = 0
    let dy = 0
    let ok = true
    let err = 0
    for (let l = top; l >= 0; l--) {
      if (l < top) {
        dx *= 2
        dy *= 2
      }
      const ax = Math.round(x / (1 << l))
      const ay = Math.round(y / (1 << l))
      const range = l === top ? 5 : 2
      let best = Infinity
      let bx = dx
      let by = dy
      for (let j = -range; j <= range; j++)
        for (let i = -range; i <= range; i++) {
          const s = sad(a[l], ax, ay, b[l], ax + dx + i, ay + dy + j, best)
          if (s < best) {
            best = s
            bx = dx + i
            by = dy + j
          }
        }
      if (best === Infinity) {
        // Near the border at a coarse level: go on with what we have, finer levels may still fit.
        if (l === 0) ok = false
        continue
      }
      dx = bx
      dy = by
      err = best
    }
    if (!ok) continue
    // Sub-pixel: parabola through the neighbours' differences.
    const at = (i: number, j: number) => sad(a[0], x, y, b[0], x + dx + i, y + dy + j, Infinity)
    const sub = (l: number, r: number) => (Number.isFinite(l) && Number.isFinite(r) && l + r - 2 * err > 1e-6 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * (l + r - 2 * err)))) : 0)
    out.push({ x, y, u: x + dx + sub(at(-1, 0), at(1, 0)), v: y + dy + sub(at(0, -1), at(0, 1)), err: err / (2 * R + 1) ** 2 })
  }
  return out
}

/** Least-squares similarity about (px, py): x' = a·x − b·y + tx, y' = b·x + a·y + ty. */
function solve(m: readonly Match[], px: number, py: number): [number, number, number, number] | null {
  const n = m.length
  if (n === 0) return null
  let mx = 0
  let my = 0
  let mu = 0
  let mv = 0
  for (const p of m) {
    mx += p.x - px
    my += p.y - py
    mu += p.u - px
    mv += p.v - py
  }
  mx /= n
  my /= n
  mu /= n
  mv /= n
  let sxx = 0
  let sa = 0
  let sb = 0
  for (const p of m) {
    const x = p.x - px - mx
    const y = p.y - py - my
    const u = p.u - px - mu
    const v = p.v - py - mv
    sxx += x * x + y * y
    sa += x * u + y * v
    sb += x * v - y * u
  }
  const a = sxx > 1e-6 ? sa / sxx : 1
  const b = sxx > 1e-6 ? sb / sxx : 0
  return [a, b, mu - a * mx + b * my, mv - b * mx - a * my]
}

const residual = (s: readonly number[], p: Match, px: number, py: number) => {
  const x = p.x - px
  const y = p.y - py
  return Math.hypot(s[0] * x - s[1] * y + s[2] - (p.u - px), s[1] * x + s[0] * y + s[3] - (p.v - py))
}

/** The motion most matches agree on, about (px, py). `support` is the share of matches that follow it. */
export function fitMotion(matches: readonly Match[], px: number, py: number, spread: number): { motion: Motion; support: number } {
  if (matches.length < 4) {
    if (matches.length === 0) return { motion: STILL, support: 0 }
    const mid = (v: number[]) => v.sort((a, b) => a - b)[v.length >> 1]
    return { motion: { dx: mid(matches.map((m) => m.u - m.x)), dy: mid(matches.map((m) => m.v - m.y)), rot: 0, scale: 1 }, support: 0.3 }
  }
  const TOL = 1.2
  let best: number[] = [1, 0, 0, 0]
  let bestN = -1
  let seed = 7
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let k = 0; k < 60; k++) {
    const i = Math.floor(rand() * matches.length)
    let j = Math.floor(rand() * matches.length)
    if (i === j) j = (j + 1) % matches.length
    if (Math.hypot(matches[i].x - matches[j].x, matches[i].y - matches[j].y) < spread * 0.15) continue
    const s = solve([matches[i], matches[j]], px, py)!
    const scale = Math.hypot(s[0], s[1])
    if (scale < 0.8 || scale > 1.25 || Math.abs(Math.atan2(s[1], s[0])) > 0.35) continue
    let n = 0
    for (const m of matches) if (residual(s, m, px, py) < TOL) n++
    if (n > bestN) {
      bestN = n
      best = s
    }
  }
  let inliers = matches.filter((m) => residual(best, m, px, py) < TOL)
  for (let k = 0; k < 3 && inliers.length >= 3; k++) {
    best = solve(inliers, px, py)!
    inliers = matches.filter((m) => residual(best, m, px, py) < TOL)
  }
  return { motion: { dx: best[2], dy: best[3], rot: Math.atan2(best[1], best[0]), scale: Math.hypot(best[0], best[1]) }, support: inliers.length / matches.length }
}

/** Camera motion from frame to frame, about the picture's centre. */
export class CameraTracker {
  private prev: Frame[] | null = null

  next(f: Frame): Motion {
    const cur = pyramid(f)
    const prev = this.prev
    this.prev = cur
    if (!prev) return STILL
    const pts = pickPoints(prev[0], { x: 0, y: 0, w: f.w, h: f.h }, 160)
    const matches = matchPoints(prev, cur, pts).filter((m) => m.err < 24)
    const { motion, support } = fitMotion(matches, f.w / 2, f.h / 2, f.w)
    // No agreement (a cut, a flash, plain sky): better no motion than a wrong one.
    return support < 0.3 ? STILL : motion
  }
}

/** Where a tracked object is: box centre (pixels), size relative to the start, turn since the start, and confidence 0..1. */
export interface TrackState {
  x: number
  y: number
  scale: number
  rot: number
  score: number
}

/** Follows the content of a box through consecutive frames. */
export class ObjectTracker {
  private prev: Frame[]
  private state: TrackState
  private readonly template: Float32Array
  private static readonly N = 24

  constructor(first: Frame, private readonly box: Box) {
    this.prev = pyramid(first)
    this.state = { x: box.x + box.w / 2, y: box.y + box.h / 2, scale: 1, rot: 0, score: 1 }
    this.template = this.sample(first, this.state)
  }

  /** The box content as an N×N picture, straightened with the state's turn and size. */
  private sample(f: Frame, s: TrackState, ox = 0, oy = 0): Float32Array {
    const N = ObjectTracker.N
    const out = new Float32Array(N * N)
    const cos = Math.cos(s.rot) * s.scale
    const sin = Math.sin(s.rot) * s.scale
    for (let j = 0, k = 0; j < N; j++)
      for (let i = 0; i < N; i++, k++) {
        const u = ((i + 0.5) / N - 0.5) * this.box.w
        const v = ((j + 0.5) / N - 0.5) * this.box.h
        const x = Math.min(f.w - 1.001, Math.max(0, s.x + ox + u * cos - v * sin))
        const y = Math.min(f.h - 1.001, Math.max(0, s.y + oy + u * sin + v * cos))
        const xi = Math.floor(x)
        const yi = Math.floor(y)
        const fx = x - xi
        const fy = y - yi
        const p = yi * f.w + xi
        out[k] = (f.d[p] * (1 - fx) + f.d[p + 1] * fx) * (1 - fy) + (f.d[p + f.w] * (1 - fx) + f.d[p + f.w + 1] * fx) * fy
      }
    return out
  }

  /** Normalised correlation of two samples (1 = same picture up to brightness and contrast), centre weighted. */
  private static ncc(a: Float32Array, b: Float32Array): number {
    const N = ObjectTracker.N
    let sw = 0
    let ma = 0
    let mb = 0
    const w = (k: number) => {
      const x = ((k % N) + 0.5) / N - 0.5
      const y = (Math.floor(k / N) + 0.5) / N - 0.5
      return Math.max(0.05, 1 - 3 * (x * x + y * y))
    }
    for (let k = 0; k < a.length; k++) {
      sw += w(k)
      ma += w(k) * a[k]
      mb += w(k) * b[k]
    }
    ma /= sw
    mb /= sw
    let ab = 0
    let aa = 0
    let bb = 0
    for (let k = 0; k < a.length; k++) {
      const x = a[k] - ma
      const y = b[k] - mb
      ab += w(k) * x * y
      aa += w(k) * x * x
      bb += w(k) * y * y
    }
    return aa < 1e-3 || bb < 1e-3 ? 0 : ab / Math.sqrt(aa * bb)
  }

  next(f: Frame): TrackState {
    const cur = pyramid(f)
    const s = this.state
    const w = this.box.w * s.scale
    const h = this.box.h * s.scale
    const pts = pickPoints(this.prev[0], { x: s.x - w * 0.45, y: s.y - h * 0.45, w: w * 0.9, h: h * 0.9 }, 60)
    const matches = matchPoints(this.prev, cur, pts).filter((m) => m.err < 30)
    const { motion, support } = fitMotion(matches, s.x, s.y, Math.max(w, h))
    let next: TrackState = {
      x: s.x + motion.dx,
      y: s.y + motion.dy,
      scale: Math.min(5, Math.max(0.2, s.scale * (support > 0.4 ? motion.scale : 1))),
      rot: s.rot + (support > 0.4 ? motion.rot : 0),
      score: 0
    }
    // Small errors add up from frame to frame: look where the original picture fits best nearby.
    const reach = support > 0.4 ? 2 : 6
    let best = -1
    let at: [number, number] = [0, 0]
    for (let step = reach > 2 ? 2 : 1; step >= 0.5; step /= 2) {
      const [cx, cy] = at
      const n = step === 0.5 ? 1 : Math.round(reach / step)
      for (let j = -n; j <= n; j++)
        for (let i = -n; i <= n; i++) {
          const c = ObjectTracker.ncc(this.template, this.sample(f, next, cx + i * step, cy + j * step))
          if (c > best) {
            best = c
            at = [cx + i * step, cy + j * step]
          }
        }
    }
    if (best > 0.6) next = { ...next, x: next.x + at[0], y: next.y + at[1] }
    next.score = Math.max(0, best)
    // Never leave the picture.
    next.x = Math.min(f.w, Math.max(0, next.x))
    next.y = Math.min(f.h, Math.max(0, next.y))
    this.prev = cur
    this.state = next
    return next
  }
}
