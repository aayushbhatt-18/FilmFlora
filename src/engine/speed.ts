import type { Clip, Keyframe, SpeedPoint } from '@shared/project'

/**
 * How a clip's time maps to its source's time, including speed ramps.
 *
 * A ramp is a list of points (source second → speed) with smooth transitions
 * between them. Anchoring it to the SOURCE means trimming, splitting or
 * moving a clip never changes which frames are slow or fast.
 *
 * Invariant kept everywhere: `clip.duration × clip.speed` is the length of
 * source the clip plays. With a ramp, `clip.speed` is therefore the average
 * speed, and code that only needs the source range can ignore the ramp.
 *
 * The ramp is evaluated as many short pieces of constant speed, so picture
 * (looked up) and sound (scheduled piece by piece) follow the same clock.
 */

export const MIN_SPEED = 0.05
export const MAX_SPEED = 20
/** Constant-speed pieces per ramp segment. */
const STEPS = 48

interface Clock {
  /** Source seconds at the piece edges, ascending. */
  s: Float64Array
  /** Timeline seconds at the same edges (0 at the first point). */
  t: Float64Array
  /** Speed inside each piece. */
  v: Float64Array
  first: number
  last: number
}

const clocks = new WeakMap<readonly SpeedPoint[], Clock>()

const clampSpeed = (v: number) => Math.min(MAX_SPEED, Math.max(MIN_SPEED, v))

/** Speed at source time `s`: eased between points, constant outside them. */
export function rampSpeed(ramp: readonly SpeedPoint[], s: number): number {
  if (s <= ramp[0].s) return clampSpeed(ramp[0].v)
  for (let i = 1; i < ramp.length; i++) {
    const b = ramp[i]
    if (s > b.s) continue
    const a = ramp[i - 1]
    const p = (s - a.s) / Math.max(1e-9, b.s - a.s)
    const e = p * p * (3 - 2 * p)
    return clampSpeed(a.v + (b.v - a.v) * e)
  }
  return clampSpeed(ramp[ramp.length - 1].v)
}

function clockOf(ramp: readonly SpeedPoint[]): Clock {
  const hit = clocks.get(ramp)
  if (hit) return hit
  const edges: number[] = [ramp[0].s]
  for (let i = 1; i < ramp.length; i++) {
    const a = ramp[i - 1]
    const b = ramp[i]
    if (b.s - a.s < 1e-9) continue
    const n = a.v === b.v ? 1 : STEPS
    for (let k = 1; k <= n; k++) edges.push(k === n ? b.s : a.s + ((b.s - a.s) * k) / n)
  }
  const n = edges.length
  const c: Clock = {
    s: Float64Array.from(edges),
    t: new Float64Array(n),
    v: new Float64Array(Math.max(0, n - 1)),
    first: clampSpeed(ramp[0].v),
    last: clampSpeed(ramp[ramp.length - 1].v)
  }
  for (let i = 1; i < n; i++) {
    c.v[i - 1] = rampSpeed(ramp, (edges[i - 1] + edges[i]) / 2)
    c.t[i] = c.t[i - 1] + (edges[i] - edges[i - 1]) / c.v[i - 1]
  }
  clocks.set(ramp, c)
  return c
}

/** Index of the piece containing `x` in ascending `xs` (−1 before, length−1 at or after the end). */
function pieceAt(xs: Float64Array, x: number): number {
  if (x < xs[0]) return -1
  let lo = 0
  let hi = xs.length - 1
  if (x >= xs[hi]) return hi
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (xs[mid] <= x) lo = mid
    else hi = mid
  }
  return lo
}

/** Ramp clock (timeline seconds from the first point) at source time `s`. */
function toClock(ramp: readonly SpeedPoint[], s: number): number {
  const c = clockOf(ramp)
  const i = pieceAt(c.s, s)
  if (i < 0) return (s - c.s[0]) / c.first
  if (i >= c.v.length) return c.t[c.t.length - 1] + (s - c.s[c.s.length - 1]) / c.last
  return c.t[i] + (s - c.s[i]) / c.v[i]
}

/** Source time at ramp clock `t`. */
function fromClock(ramp: readonly SpeedPoint[], t: number): number {
  const c = clockOf(ramp)
  const i = pieceAt(c.t, t)
  if (i < 0) return c.s[0] + t * c.first
  if (i >= c.v.length) return c.s[c.s.length - 1] + (t - c.t[c.t.length - 1]) * c.last
  return c.s[i] + (t - c.t[i]) * c.v[i]
}

/** Source seconds the clip plays. */
export const sourceLength = (clip: Clip): number => clip.duration * clip.speed

/** Source time `local` seconds into the clip; `local` may lie outside it (footage beyond the trim). */
export function sourceAt(clip: Clip, local: number): number {
  const r = clip.ramp
  if (!r?.length) return clip.reversed ? clip.sourceIn + (clip.duration - local) * clip.speed : clip.sourceIn + local * clip.speed
  return clip.reversed ? fromClock(r, toClock(r, clip.sourceIn + sourceLength(clip)) - local) : fromClock(r, toClock(r, clip.sourceIn) + local)
}

/** The inverse of `sourceAt`: seconds into the clip at which source time `s` plays. */
export function localAt(clip: Clip, s: number): number {
  const r = clip.ramp
  if (!r?.length) return clip.reversed ? clip.duration - (s - clip.sourceIn) / clip.speed : (s - clip.sourceIn) / clip.speed
  return clip.reversed ? toClock(r, clip.sourceIn + sourceLength(clip)) - toClock(r, s) : toClock(r, s) - toClock(r, clip.sourceIn)
}

/** Playback speed `local` seconds into the clip. */
export function speedAt(clip: Clip, local: number): number {
  return clip.ramp?.length ? rampSpeed(clip.ramp, sourceAt(clip, local)) : clip.speed
}

/** Source fields of the clip when it shows its own times `from`..`to` instead of 0..duration. */
export function windowOf(clip: Clip, from: number, to: number): Pick<Clip, 'sourceIn' | 'speed' | 'duration'> {
  const duration = to - from
  // A still (freeze frame) shows the same source frame however it is trimmed.
  if (clip.kind === 'image') return { sourceIn: clip.sourceIn, speed: clip.speed, duration }
  const sourceIn = sourceAt(clip, clip.reversed ? to : from)
  if (!clip.ramp?.length) return { sourceIn, speed: clip.speed, duration }
  return { sourceIn, speed: Math.abs(sourceAt(clip, to) - sourceAt(clip, from)) / Math.max(1e-9, duration), duration }
}

/** Keyframes of `before` moved so each stays on its frame now that the clip runs at the speed of `after`. */
export function retimeKeyframes(before: Clip, after: Clip): Record<string, Keyframe[]> {
  const out: Record<string, Keyframe[]> = {}
  for (const [key, kfs] of Object.entries(before.keyframes)) out[key] = kfs.map((k) => ({ ...k, t: localAt(after, sourceAt(before, k.t)) }))
  return out
}

/** A transition may take at most half of the clip it leads into. */
export const fitTransition = (c: Clip): Clip =>
  c.transitionIn && c.transitionIn.duration > c.duration / 2 ? { ...c, transitionIn: { ...c.transitionIn, duration: c.duration / 2 } } : c

/** The clip with another ramp (or constant speed `speed`), playing the same source range. */
export function withSpeed(clip: Clip, to: { speed: number } | { ramp: SpeedPoint[] }): Clip {
  const span = sourceLength(clip)
  let next: Clip
  if ('ramp' in to && to.ramp.length) {
    const ramp = to.ramp.map((p) => ({ s: p.s, v: clampSpeed(p.v) })).sort((a, b) => a.s - b.s)
    const duration = toClock(ramp, clip.sourceIn + span) - toClock(ramp, clip.sourceIn)
    next = { ...clip, ramp, duration, speed: span / duration }
  } else {
    const speed = 'speed' in to ? to.speed : clip.speed
    const { ramp: _old, ...rest } = clip
    next = { ...rest, speed, duration: span / speed }
  }
  return fitTransition({ ...next, keyframes: retimeKeyframes(clip, next) })
}

/** Constant-speed pieces of the clip between source times `a` < `b`, in source order: [from, to, speed]. */
export function speedPieces(clip: Clip, a: number, b: number): [number, number, number][] {
  if (!clip.ramp?.length) return [[a, b, clip.speed]]
  const c = clockOf(clip.ramp)
  const out: [number, number, number][] = []
  const push = (x: number, y: number, v: number) => {
    const lo = Math.max(a, x)
    const hi = Math.min(b, y)
    if (hi - lo > 1e-9) out.push([lo, hi, v])
  }
  push(-Infinity, c.s[0], c.first)
  for (let i = 0; i < c.v.length; i++) push(c.s[i], c.s[i + 1], c.v[i])
  push(c.s[c.s.length - 1], Infinity, c.last)
  return out
}

/** Ramp presets as (position in the clip 0..1, speed) points. */
export const RAMP_PRESETS: Record<string, [number, number][]> = {
  Montage: [[0, 3.5], [0.14, 3.5], [0.28, 0.6], [0.44, 0.6], [0.56, 3.5], [0.7, 3.5], [0.82, 0.6], [1, 0.6]],
  'Hero Moment': [[0, 2.4], [0.32, 2.4], [0.46, 0.35], [0.62, 0.35], [0.76, 2.4], [1, 2.4]],
  'Bullet Time': [[0, 4], [0.4, 4], [0.45, 0.2], [0.58, 0.2], [0.63, 4], [1, 4]],
  'Jump Cut': [[0, 1], [0.24, 1], [0.25, 6], [0.42, 6], [0.43, 1], [0.62, 1], [0.63, 6], [0.8, 6], [0.81, 1], [1, 1]],
  'Flash In': [[0, 6], [0.3, 4], [0.55, 1], [1, 1]],
  'Flash Out': [[0, 1], [0.45, 1], [0.7, 4], [1, 6]]
}

/** Ramp points for a clip from positions 0..1 in what it plays (position 0 is its first frame, also when reversed). */
export function rampFrom(clip: Clip, points: readonly (readonly [number, number])[]): SpeedPoint[] {
  const span = sourceLength(clip)
  return points.map(([p, v]) => ({ s: clip.sourceIn + (clip.reversed ? 1 - p : p) * span, v })).sort((a, b) => a.s - b.s)
}

/** Position 0..1 of a ramp point in what the clip plays. */
export const rampPosition = (clip: Clip, p: SpeedPoint): number => {
  const x = (p.s - clip.sourceIn) / Math.max(1e-9, sourceLength(clip))
  return clip.reversed ? 1 - x : x
}
