import type { Span } from './mix'

/**
 * Finding speech, silence and beats in sound. Pure number crunching: runs in
 * a worker for whole files, and is unit-tested on synthetic sound.
 */

// ------------------------------------------------------------ silence

export interface SilenceOptions {
  /** Level below which sound counts as silence, in dB of full scale. */
  threshold: number
  /** Shortest pause to report, in seconds. */
  minSilence: number
  /** Sound kept on each side of speech, in seconds. */
  padding: number
}

/** Parts of peaks[from..to) (one byte per 1/pps seconds) louder than the threshold, as seconds. */
export function soundSpans(peaks: ArrayLike<number>, pps: number, from: number, to: number, o: SilenceOptions): Span[] {
  const level = Math.max(1, Math.pow(10, o.threshold / 20) * 255)
  const a = Math.max(0, Math.floor(from * pps))
  const b = Math.min(peaks.length, Math.ceil(to * pps))
  const spans: Span[] = []
  let start = -1
  let quiet = 0
  const gap = Math.max(1, Math.round(o.minSilence * pps))
  for (let i = a; i < b; i++) {
    if (peaks[i] >= level) {
      if (start < 0) start = i
      quiet = 0
    } else if (start >= 0 && ++quiet >= gap) {
      spans.push({ start, end: i - quiet + 1 })
      start = -1
      quiet = 0
    }
  }
  if (start >= 0) spans.push({ start, end: b - quiet })
  // Ignore clicks: sound shorter than 50 ms is not speech.
  const out: Span[] = []
  for (const s of spans) {
    if (s.end - s.start < 0.05 * pps) continue
    const padded = { start: Math.max(from, s.start / pps - o.padding), end: Math.min(to, s.end / pps + o.padding) }
    const last = out[out.length - 1]
    if (last && padded.start <= last.end) last.end = padded.end
    else out.push(padded)
  }
  return out
}

/** A threshold that separates this sound's speech from its own background, in dB. */
export function suggestThreshold(peaks: ArrayLike<number>): number {
  const sorted = Array.from(peaks).filter((p) => p > 0).sort((a, b) => a - b)
  if (sorted.length < 20) return -40
  const db = (p: number) => 20 * Math.log10(Math.max(1, p) / 255)
  const floor = db(sorted[Math.floor(sorted.length * 0.1)])
  const loud = db(sorted[Math.floor(sorted.length * 0.9)])
  return Math.round(Math.max(-60, Math.min(-15, floor + Math.max(4, (loud - floor) * 0.35))))
}

// ------------------------------------------------------------ beats

/** In-place radix-2 FFT of complex data. */
function fft(re: Float32Array, im: Float32Array): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wr = Math.cos(ang)
    const wi = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let cr = 1
      let ci = 0
      for (let k = 0; k < len / 2; k++) {
        const a = i + k
        const b = a + len / 2
        const tr = re[b] * cr - im[b] * ci
        const ti = re[b] * ci + im[b] * cr
        re[b] = re[a] - tr
        im[b] = im[a] - ti
        re[a] += tr
        im[a] += ti
        const t = cr * wr - ci * wi
        ci = cr * wi + ci * wr
        cr = t
      }
    }
  }
}

const FFT_SIZE = 1024
const HOP = 128

export interface BeatResult {
  /** Beat times in seconds. */
  beats: number[]
  bpm: number
}

/** Onset strength per hop: how much energy rises from one spectrum to the next, in log-spaced bands. */
function onsetEnvelope(x: Float32Array, rate: number): Float32Array {
  const frames = Math.max(0, Math.floor((x.length - FFT_SIZE) / HOP) + 1)
  const env = new Float32Array(frames)
  const win = Float32Array.from({ length: FFT_SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FFT_SIZE))
  const BANDS = 24
  const edges = Array.from({ length: BANDS + 1 }, (_, b) => Math.round((40 * Math.pow(Math.min(5000, rate / 2) / 40, b / BANDS) * FFT_SIZE) / rate))
  const re = new Float32Array(FFT_SIZE)
  const im = new Float32Array(FFT_SIZE)
  let prev = new Float32Array(BANDS)
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < FFT_SIZE; i++) {
      re[i] = x[f * HOP + i] * win[i]
      im[i] = 0
    }
    fft(re, im)
    const bands = new Float32Array(BANDS)
    let flux = 0
    for (let b = 0; b < BANDS; b++) {
      let e = 0
      for (let k = edges[b]; k < Math.max(edges[b] + 1, edges[b + 1]); k++) e += re[k] * re[k] + im[k] * im[k]
      bands[b] = Math.log1p(e * 50)
      if (f > 0) flux += Math.max(0, bands[b] - prev[b])
    }
    env[f] = flux
    prev = bands
  }
  // Remove the slow trend so quiet and loud passages count alike.
  const R = Math.round((0.5 * rate) / HOP)
  const out = new Float32Array(frames)
  let sum = 0
  for (let i = 0; i < Math.min(R, frames); i++) sum += env[i]
  for (let i = 0; i < frames; i++) {
    if (i + R < frames) sum += env[i + R]
    if (i - R - 1 >= 0) sum -= env[i - R - 1]
    out[i] = Math.max(0, env[i] - sum / (Math.min(frames - 1, i + R) - Math.max(0, i - R) + 1))
  }
  return out
}

/** Beat period in hops: the strongest autocorrelation lag, preferring tempos near 120 BPM. */
function tempo(env: Float32Array, hopRate: number): number {
  const lo = Math.round((60 / 200) * hopRate)
  const hi = Math.round((60 / 55) * hopRate)
  const ac = (lag: number): number => {
    let s = 0
    for (let i = lag; i < env.length; i++) s += env[i] * env[i - lag]
    return s / Math.max(1, env.length - lag)
  }
  const r = new Map<number, number>()
  const at = (lag: number) => {
    if (!r.has(lag)) r.set(lag, lag > 0 && lag < env.length ? ac(lag) : 0)
    return r.get(lag)!
  }
  let best = lo
  let score = -1
  for (let lag = lo; lag <= hi; lag++) {
    const bpm = (60 * hopRate) / lag
    const prior = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 120) / 0.9, 2))
    const v = (at(lag) + 0.5 * Math.max(at(2 * lag - 1), at(2 * lag), at(2 * lag + 1))) * prior
    if (v > score) {
      score = v
      best = lag
    }
  }
  // Refine with the same beat eight periods later: a fraction of a hop matters over a whole song.
  let fine = best
  let top = -1
  for (let l = best * 8 - 8; l <= best * 8 + 8; l++)
    if (at(l) > top) {
      top = at(l)
      fine = l / 8
    }
  return fine
}

/** Finds the beats of mono sound `x`: spectral onsets, tempo, then the beat sequence that best fits both. */
export function detectBeats(x: Float32Array, rate: number): BeatResult {
  const env = onsetEnvelope(x, rate)
  const hopRate = rate / HOP
  if (env.length < hopRate * 2) return { beats: [], bpm: 0 }
  let peak = 0
  let energy = 0
  for (const v of env) {
    peak = Math.max(peak, v)
    energy += v
  }
  if (peak < 1e-3 || energy === 0) return { beats: [], bpm: 0 }
  const period = tempo(env, hopRate)
  // Dynamic programming (after Ellis 2007): each beat scores its onset plus its
  // best predecessor, minus a penalty for straying from the tempo.
  const TIGHT = 100
  const n = env.length
  const score = new Float32Array(n)
  const back = new Int32Array(n).fill(-1)
  const std = Math.sqrt(env.reduce((a, v) => a + v * v, 0) / n) || 1
  const lags = { a: Math.round(period / 2), b: Math.round(period * 2) }
  const cost = new Float32Array(lags.b + 1)
  for (let l = lags.a; l <= lags.b; l++) cost[l] = -TIGHT * Math.pow(Math.log(l / period), 2)
  for (let i = 0; i < n; i++) {
    let best = 0
    for (let l = lags.a; l <= lags.b && l <= i; l++) {
      const s = score[i - l] + cost[l]
      if (s > best) {
        best = s
        back[i] = i - l
      }
    }
    score[i] = env[i] / std + best
  }
  let end = n - 1
  for (let i = Math.max(0, Math.floor(n - period)); i < n; i++) if (score[i] > score[end]) end = i
  const idx: number[] = []
  for (let i = end; i >= 0; i = back[i]) idx.push(i)
  idx.reverse()
  // The window's rise is strongest about 3/4 into it: report the attack itself.
  const shift = (FFT_SIZE * 0.6) / rate
  const beats = idx.map((i) => {
    // Parabolic refinement between hops.
    const [a, b, c] = [env[i - 1] ?? 0, env[i], env[i + 1] ?? 0]
    const d = a - 2 * b + c
    return (i + (d < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / d)) : 0)) / hopRate + shift
  })
  return { beats: beats.map((t) => Math.round(t * 1000) / 1000), bpm: Math.round(((60 * hopRate) / period) * 10) / 10 }
}

/** Mono, low-rate copy of interleaved s16 PCM (averaging `factor` frames), enough for rhythm. */
export function reduceForAnalysis(pcm: Int16Array, channels: number, factor: number): Float32Array {
  const frames = Math.floor(pcm.length / channels / factor)
  const out = new Float32Array(frames)
  const k = 1 / (32768 * channels * factor)
  for (let i = 0, p = 0; i < frames; i++) {
    let s = 0
    for (let j = 0; j < factor * channels; j++) s += pcm[p++]
    out[i] = s * k
  }
  return out
}
