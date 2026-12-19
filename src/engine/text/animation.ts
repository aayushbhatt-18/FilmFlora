/**
 * Text animation maths: what one animated piece of a title (a character, word
 * or line) looks like at a given moment. Offsets are in ems so a preset looks
 * the same at every text size. Pure, so it is unit-tested directly.
 */

export interface UnitState {
  alpha: number
  dx: number
  dy: number
  scaleX: number
  scaleY: number
  /** Radians. */
  rot: number
  /** Blur radius in ems. */
  blur: number
  /** Hue rotation in degrees. */
  hue: number
  /** Draw a random glyph instead of the real one. */
  scramble: boolean
}

export const restState = (): UnitState => ({ alpha: 1, dx: 0, dy: 0, scaleX: 1, scaleY: 1, rot: 0, blur: 0, hue: 0, scramble: false })

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const outCubic = (p: number) => 1 - Math.pow(1 - p, 3)
const outBack = (p: number) => 1 + 2.70158 * Math.pow(p - 1, 3) + 1.70158 * Math.pow(p - 1, 2)
const outBounce = (p: number): number => {
  const n = 7.5625
  const d = 2.75
  if (p < 1 / d) return n * p * p
  if (p < 2 / d) return n * (p - 1.5 / d) ** 2 + 0.75
  if (p < 2.5 / d) return n * (p - 2.25 / d) ** 2 + 0.9375
  return n * (p - 2.625 / d) ** 2 + 0.984375
}
const noise = (n: number) => {
  const s = Math.sin(n * 127.1) * 43758.5453
  return s - Math.floor(s)
}

/**
 * Progress (0 hidden … 1 settled) of unit `i` of `n` when the whole animation
 * is `p` of the way through: units start one after another and overlap.
 */
export function staggered(p: number, i: number, n: number): number {
  if (n <= 1) return clamp01(p)
  // Few units overlap a lot; long texts run as a travelling wave.
  const span = Math.max(0.25, 1 / Math.sqrt(n))
  return clamp01((p - (i / (n - 1)) * (1 - span)) / span)
}

/** Applies an In (or, with p running backwards, Out) preset at progress `p` to `s`. */
export function applyTextPreset(s: UnitState, preset: string, p: number, i: number): void {
  if (preset === 'None' || p >= 1) return
  const e = outCubic(p)
  switch (preset) {
    case 'Typewriter':
      s.alpha *= p > 0 ? 1 : 0
      break
    case 'Fade':
      s.alpha *= e
      break
    case 'Fade Up':
      s.alpha *= e
      s.dy += (1 - e) * 0.7
      break
    case 'Bounce':
      s.alpha *= clamp01(p * 4)
      s.dy -= (1 - outBounce(p)) * 1.4
      break
    case 'Wave':
      s.alpha *= clamp01(p * 2)
      s.dy += Math.sin(p * Math.PI * 2) * (1 - p) * 0.55
      break
    case 'Glitch': {
      const k = Math.floor(p * 9) + i * 31
      s.alpha *= p <= 0 ? 0 : noise(k) > 0.35 ? 1 : 0.15
      s.dx += (noise(k + 3) - 0.5) * (1 - p) * 1.1
      s.dy += (noise(k + 7) - 0.5) * (1 - p) * 0.5
      s.hue += (noise(k + 11) - 0.5) * 240 * (1 - p)
      break
    }
    case 'Pop': {
      const b = Math.max(0, outBack(p))
      s.alpha *= clamp01(p * 5)
      s.scaleX *= b
      s.scaleY *= b
      break
    }
    case 'Slide Left':
      s.alpha *= e
      s.dx += (1 - e) * 1.8
      break
    case 'Zoom In':
      s.alpha *= e
      s.scaleX *= 2.2 - 1.2 * e
      s.scaleY *= 2.2 - 1.2 * e
      break
    case 'Drop':
      s.alpha *= clamp01(p * 3)
      s.dy -= (1 - e) * 2
      s.rot += (1 - e) * (i % 2 ? 0.5 : -0.5)
      break
    case 'Spin':
      s.alpha *= e
      s.rot -= (1 - e) * Math.PI
      s.scaleX *= 0.3 + 0.7 * e
      s.scaleY *= 0.3 + 0.7 * e
      break
    case 'Flip':
      s.alpha *= clamp01(p * 3)
      s.scaleY *= Math.max(0.001, Math.cos(((1 - e) * Math.PI) / 2))
      break
    case 'Blur':
      s.alpha *= e
      s.blur += (1 - e) * 0.5
      break
    case 'Stretch':
      s.alpha *= clamp01(p * 3)
      s.scaleX *= Math.max(0.001, outBack(p))
      break
    case 'Scramble':
      s.alpha *= p > 0 ? 1 : 0
      s.scramble = true
      break
  }
}

/** Applies a looping animation at clip-local time `t` (already scaled by its speed). */
export function applyTextLoop(s: UnitState, preset: string, t: number, i: number): void {
  switch (preset) {
    case 'Wave':
      s.dy += Math.sin(t * 5 - i * 0.55) * 0.14
      break
    case 'Pulse': {
      const k = 1 + Math.pow(Math.max(0, Math.sin(t * 5)), 3) * 0.12
      s.scaleX *= k
      s.scaleY *= k
      break
    }
    case 'Float':
      s.dy += Math.sin(t * 1.8 + i * 1.7) * 0.07
      s.rot += Math.sin(t * 1.3 + i * 2.3) * 0.05
      break
    case 'Shake': {
      const f = Math.floor(t * 18) + i * 17
      s.dx += (noise(f) - 0.5) * 0.09
      s.dy += (noise(f + 5) - 0.5) * 0.09
      s.rot += (noise(f + 9) - 0.5) * 0.08
      break
    }
    case 'Flicker':
      s.alpha *= noise(Math.floor(t * 14)) > 0.16 ? 1 : 0.45
      if (noise(Math.floor(t * 3) * 7 + i) > 0.94) s.alpha *= 0.3
      break
    case 'Swing':
      s.rot += Math.sin(t * 3 - i * 0.35) * 0.16
      break
    case 'Rainbow':
      s.hue += (t * 140 + i * 22) % 360
      break
  }
}

/**
 * Index of the word being sung/spoken at clip-local time `t`, for karaoke
 * highlighting. Uses real word times when known, else spreads the words over
 * the clip by their length.
 */
export function activeWord(words: readonly string[], times: readonly number[], duration: number, t: number): number {
  if (times.length === words.length && times.length > 0) {
    let i = -1
    while (i + 1 < times.length && times[i + 1] <= t + 1e-6) i++
    return i
  }
  const weights = words.map((w) => w.length + 1.5)
  const total = weights.reduce((a, b) => a + b, 0)
  let acc = 0
  for (let i = 0; i < words.length; i++) {
    acc += (weights[i] / total) * duration * 0.94
    if (t < acc) return i
  }
  return words.length - 1
}
