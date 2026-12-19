import type { Clip, Easing, Keyframe, PropValue } from '@shared/project'
import { getNum, type PropKey } from './properties'

/**
 * Keyframe animation for clip properties.
 *
 * A keyframed property stores a list of keyframes, each with a time in
 * clip-local timeline seconds (0 = the clip's first frame), a value and the
 * easing of the segment that starts at it. Keyframes are kept sorted by time.
 *
 * Times are anchored to the clip's content: trimming the head of a clip,
 * splitting it or cropping it shifts the keyframes so every keyframe stays on
 * the same frame of the clip; a speed change scales them. Keyframes that end
 * up outside the clip are kept (trimming back out restores them) and still
 * shape the curve, so a split never changes what either half shows.
 *
 * Everything here is pure and shared by preview, audio and export.
 */

export const EASINGS: readonly Easing[] = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold', 'bezier']

export const EASING_LABELS: Record<Easing, string> = {
  linear: 'Linear',
  easeIn: 'Ease In',
  easeOut: 'Ease Out',
  easeInOut: 'Ease In & Out',
  hold: 'Hold',
  bezier: 'Custom Bezier'
}

/** CSS-style cubic-bezier control points (x1, y1, x2, y2) for each smooth easing. */
export const EASING_CURVES: Record<Exclude<Easing, 'hold'>, [number, number, number, number]> = {
  linear: [0, 0, 1, 1],
  easeIn: [0.42, 0, 1, 1],
  easeOut: [0, 0, 0.58, 1],
  easeInOut: [0.42, 0, 0.58, 1],
  bezier: [0.25, 0.1, 0.25, 1]
}

/** Two keyframes closer than this (seconds) are the same keyframe. */
export const KEYFRAME_EPS = 1e-4

/**
 * Evaluates the CSS cubic-bezier timing function through (0,0), (x1,y1),
 * (x2,y2), (1,1) at progress `p`. x1 and x2 are clamped to [0, 1] so the
 * curve is a function of time; y may overshoot (anticipation/bounce).
 */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number, p: number): number {
  if (p <= 0) return 0
  if (p >= 1) return 1
  x1 = Math.min(1, Math.max(0, x1))
  x2 = Math.min(1, Math.max(0, x2))
  const cx = 3 * x1
  const bx = 3 * (x2 - x1) - cx
  const ax = 1 - cx - bx
  const cy = 3 * y1
  const by = 3 * (y2 - y1) - cy
  const ay = 1 - cy - by
  const sampleX = (s: number) => ((ax * s + bx) * s + cx) * s
  const sampleY = (s: number) => ((ay * s + by) * s + cy) * s
  const slopeX = (s: number) => (3 * ax * s + 2 * bx) * s + cx
  // Newton-Raphson for the curve parameter whose x is p, then bisection if it stalls.
  let s = p
  for (let i = 0; i < 8; i++) {
    const err = sampleX(s) - p
    if (Math.abs(err) < 1e-7) return sampleY(s)
    const d = slopeX(s)
    if (Math.abs(d) < 1e-6) break
    s -= err / d
  }
  let lo = 0
  let hi = 1
  s = p
  for (let i = 0; i < 40; i++) {
    const x = sampleX(s)
    if (Math.abs(x - p) < 1e-7) break
    if (x < p) lo = s
    else hi = s
    s = (lo + hi) / 2
  }
  return sampleY(s)
}

/** Eased progress through the segment that starts at keyframe `k`. */
export function easeProgress(k: Pick<Keyframe, 'easing' | 'bezier'>, p: number): number {
  if (k.easing === 'hold') return p >= 1 ? 1 : 0
  const [x1, y1, x2, y2] = k.easing === 'bezier' && k.bezier ? k.bezier : EASING_CURVES[k.easing]
  if (k.easing === 'linear') return Math.min(1, Math.max(0, p))
  return cubicBezier(x1, y1, x2, y2, p)
}

/**
 * Value of a keyframed property at clip-local time `t`. Before the first
 * keyframe the value holds at the first; after the last, at the last.
 */
export function valueAt(kfs: readonly Keyframe[], t: number): number {
  const n = kfs.length
  if (n === 0) return 0
  if (t <= kfs[0].t) return kfs[0].v
  if (t >= kfs[n - 1].t) return kfs[n - 1].v
  // Binary search for the segment [i, i+1] containing t.
  let lo = 0
  let hi = n - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (kfs[mid].t <= t) lo = mid
    else hi = mid
  }
  const a = kfs[lo]
  const b = kfs[hi]
  const span = b.t - a.t
  if (span <= KEYFRAME_EPS) return b.v
  return a.v + (b.v - a.v) * easeProgress(a, (t - a.t) / span)
}

export const keyframesOf = (clip: Clip, key: string): readonly Keyframe[] | undefined => {
  const k = clip.keyframes[key]
  return k && k.length > 0 ? k : undefined
}

export const isKeyframed = (clip: Clip, key: string): boolean => !!keyframesOf(clip, key)

/** True when any property of the clip is animated with keyframes. */
export const hasAnyKeyframes = (clip: Clip): boolean => Object.values(clip.keyframes).some((k) => k.length > 0)

/** Index of the keyframe at clip-local time `t` (within `tolerance` seconds), or −1. */
export function keyframeIndexAt(kfs: readonly Keyframe[], t: number, tolerance = KEYFRAME_EPS): number {
  let best = -1
  let bestD = tolerance
  kfs.forEach((k, i) => {
    const d = Math.abs(k.t - t)
    if (d <= bestD) {
      best = i
      bestD = d
    }
  })
  return best
}

const sortKfs = (kfs: Keyframe[]): Keyframe[] => kfs.sort((a, b) => a.t - b.t)

/**
 * Sets the value at `t`: updates the keyframe there (within `tolerance`) or
 * inserts a new one, inheriting the easing of the segment it lands in.
 */
export function upsertKeyframe(kfs: readonly Keyframe[], t: number, v: number, newId: () => string, tolerance = KEYFRAME_EPS): Keyframe[] {
  const i = keyframeIndexAt(kfs, t, tolerance)
  if (i >= 0) return kfs.map((k, j) => (j === i ? { ...k, v } : k))
  const before = [...kfs].reverse().find((k) => k.t < t)
  const easing: Easing = before?.easing ?? 'linear'
  const k: Keyframe = { id: newId(), t, v, easing }
  if (easing === 'bezier' && before?.bezier) k.bezier = [...before.bezier]
  return sortKfs([...kfs, k])
}

/** Shifts every keyframe of the clip by `delta` seconds (head trims, splits, crops). */
export function shiftKeyframes(clip: Clip, delta: number): Clip {
  if (Math.abs(delta) < 1e-12 || !hasAnyKeyframes(clip)) return clip
  const keyframes: Record<string, Keyframe[]> = {}
  for (const [key, kfs] of Object.entries(clip.keyframes)) keyframes[key] = kfs.map((k) => ({ ...k, t: k.t + delta }))
  return { ...clip, keyframes }
}

/** Distinct keyframe times of the clip inside [0, duration], for the timeline's keyframe dots. */
export function keyframeTimes(clip: Clip, key?: string): number[] {
  const lists = key ? [clip.keyframes[key] ?? []] : Object.values(clip.keyframes)
  const times: number[] = []
  for (const kfs of lists) for (const k of kfs) if (k.t >= -KEYFRAME_EPS && k.t <= clip.duration + KEYFRAME_EPS) times.push(k.t)
  times.sort((a, b) => a - b)
  return times.filter((t, i) => i === 0 || t - times[i - 1] > KEYFRAME_EPS)
}

/** Clip-local time of the keyframe before/after `t` (any property, or just `key`). */
export function adjacentKeyframe(clip: Clip, t: number, dir: -1 | 1, key?: string): number | null {
  const times = keyframeTimes(clip, key)
  const eps = 1e-3
  if (dir < 0) {
    for (let i = times.length - 1; i >= 0; i--) if (times[i] < t - eps) return times[i]
  } else {
    for (const x of times) if (x > t + eps) return x
  }
  return null
}

/** A numeric property at clip-local time `t`: interpolated when keyframed, else its value. */
export function propAt(clip: Clip, key: PropKey, t: number): number {
  const kfs = keyframesOf(clip, key)
  return kfs ? valueAt(kfs, t) : getNum(clip, key)
}

/**
 * Times inside [from, to] at which to sample a keyframed property so that
 * straight-line ramps between samples follow its curve closely: every
 * keyframe, plus a sample every `step` seconds wherever the value changes.
 */
export function automationTimes(kfs: readonly Keyframe[], from: number, to: number, step = 0.05): number[] {
  const out = new Set<number>()
  for (let i = 0; i < kfs.length; i++) {
    const a = kfs[i]
    if (a.t >= from && a.t <= to) out.add(a.t)
    const b = kfs[i + 1]
    if (!b || a.v === b.v) continue
    const lo = Math.max(from, a.t)
    const hi = Math.min(to, b.t)
    if (a.easing === 'hold') {
      // A hold jumps right before the next keyframe.
      if (b.t - 1e-3 > lo && b.t - 1e-3 < hi) out.add(b.t - 1e-3)
      continue
    }
    if (a.easing === 'linear' && step <= 0) continue
    for (let t = Math.ceil(lo / step) * step; t < hi; t += step) out.add(t)
  }
  return [...out].sort((x, y) => x - y)
}

// ------------------------------------------------------------ evaluation cache

const evalCache = new WeakMap<Clip, { t: number; out: Clip }>()

/**
 * The clip as it is at clip-local time `t`: a copy whose keyframed numeric
 * props hold their interpolated values, so every reader (geometry, colour,
 * compositing, audio) can keep using plain `getNum`. Clips without keyframes
 * come back unchanged (same object), which keeps the preview's caches valid.
 */
export function evaluateClip(clip: Clip, t: number): Clip {
  if (!hasAnyKeyframes(clip)) return clip
  const hit = evalCache.get(clip)
  if (hit && hit.t === t) return hit.out
  const props: Record<string, PropValue> = { ...clip.props }
  for (const [key, kfs] of Object.entries(clip.keyframes)) if (kfs.length) props[key] = valueAt(kfs, t)
  const out = { ...clip, props }
  evalCache.set(clip, { t, out })
  return out
}
