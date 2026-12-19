/**
 * The audio library's sounds, synthesised from scratch: original music loops
 * and sound effects with no samples and nothing to license or download. The
 * same name always renders the same sound.
 */

export interface StereoSound {
  left: Float32Array
  right: Float32Array
}

const TAU = Math.PI * 2
const midi = (n: number): number => 440 * Math.pow(2, (n - 69) / 12)

function random(seedText: string): () => number {
  let h = 2166136261
  for (const c of seedText) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  let s = h >>> 0 || 1
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

class Mix {
  readonly left: Float32Array
  readonly right: Float32Array
  constructor(
    readonly rate: number,
    seconds: number,
    /** Wrap sounds that ring past the end back to the start (seamless loops). */
    readonly wrap = false
  ) {
    const n = Math.round(rate * seconds)
    this.left = new Float32Array(n)
    this.right = new Float32Array(n)
  }
  add(t: number, seconds: number, pan: number, fn: (s: number) => number): void {
    const start = Math.round(t * this.rate)
    const n = Math.round(seconds * this.rate)
    const gl = Math.cos(((pan + 1) * Math.PI) / 4)
    const gr = Math.sin(((pan + 1) * Math.PI) / 4)
    const len = this.left.length
    for (let i = 0; i < n; i++) {
      let j = start + i
      if (j >= len) {
        if (!this.wrap) break
        j %= len
      }
      const v = fn(i / this.rate)
      this.left[j] += v * gl
      this.right[j] += v * gr
    }
  }
}

/** Attack/decay envelope with a short release so notes never click. */
const env = (s: number, dur: number, attack: number, decay: number, release = 0.03): number =>
  Math.min(1, s / attack) * Math.exp(-Math.max(0, s - attack) / decay) * Math.min(1, Math.max(0, (dur - s) / release))

// ------------------------------------------------------------ instruments

function pluck(m: Mix, t: number, note: number, dur: number, vol: number, pan: number, bright: number): void {
  const f = midi(note)
  m.add(t, dur, pan, (s) => {
    let v = 0
    for (let h = 1; h <= 6; h++) v += (Math.sin(TAU * f * h * s) / h) * Math.exp(-s * h * (4 - 3 * bright))
    return v * vol * env(s, dur, 0.004, 0.5)
  })
}
function pad(m: Mix, t: number, note: number, dur: number, vol: number, pan: number): void {
  const f = midi(note)
  m.add(t, dur + 0.6, pan, (s) => {
    const a = Math.min(1, s / 0.5) * Math.min(1, Math.max(0, (dur + 0.6 - s) / 0.6))
    return vol * a * (Math.sin(TAU * f * s + 0.15 * Math.sin(TAU * 0.3 * s)) + 0.5 * Math.sin(TAU * f * 1.004 * s) + 0.3 * Math.sin(TAU * f * 2 * s) + 0.12 * Math.sin(TAU * f * 3.003 * s))
  })
}
function bass(m: Mix, t: number, note: number, dur: number, vol: number): void {
  const f = midi(note)
  m.add(t, dur, 0, (s) => vol * env(s, dur, 0.006, 0.7) * Math.tanh(1.4 * (Math.sin(TAU * f * s) + 0.35 * Math.sin(TAU * 2 * f * s) + 0.15 * Math.sin(TAU * 3 * f * s))))
}
function kick(m: Mix, t: number, vol: number): void {
  let phase = 0
  m.add(t, 0.35, 0, (s) => {
    phase += (TAU * (45 + 110 * Math.exp(-s * 28))) / m.rate
    return vol * Math.sin(phase) * env(s, 0.35, 0.002, 0.12)
  })
}
function noiseHit(m: Mix, t: number, dur: number, vol: number, pan: number, decay: number, highpass: number, rnd: () => number): void {
  let prev = 0
  let hp = 0
  const a = Math.exp((-TAU * highpass) / m.rate)
  m.add(t, dur, pan, (s) => {
    const x = rnd() * 2 - 1
    hp = a * (hp + x - prev)
    prev = x
    return vol * hp * env(s, dur, 0.001, decay)
  })
}

// ------------------------------------------------------------ music

interface Style {
  bpm: number
  /** MIDI note the chords are built on. */
  root: number
  drums: number
  bright: number
  lead: number
  pads: number
  swing: number
  crackle?: number
}

const MAJ = [0, 4, 7]
const MIN = [0, 3, 7]
const on = (offset: number, chord: number[]): number[] => chord.map((n) => n + offset)

/** Chord sequences (one chord per bar, semitones above the root) by category. */
const PROGRESSIONS: Record<string, number[][][]> = {
  Upbeat: [
    [on(0, MAJ), on(7, MAJ), on(9, MIN), on(5, MAJ)],
    [on(0, MAJ), on(5, MAJ), on(9, MIN), on(7, MAJ)]
  ],
  Chill: [
    [on(0, [0, 3, 7, 10]), on(5, [0, 4, 7, 10]), on(-2, [0, 4, 7, 11]), on(3, [0, 4, 7, 11])],
    [on(2, [0, 3, 7, 10]), on(7, [0, 4, 7, 10]), on(0, [0, 4, 7, 11]), on(9, [0, 3, 7, 10])]
  ],
  Cinematic: [
    [on(0, MIN), on(-4, MAJ), on(3, MAJ), on(-2, MAJ)],
    [on(0, MIN), on(5, MIN), on(-4, MAJ), on(-5, MAJ)]
  ],
  Corporate: [
    [on(0, MAJ), on(9, MIN), on(5, MAJ), on(7, MAJ)],
    [on(5, MAJ), on(7, MAJ), on(0, MAJ), on(0, MAJ)]
  ]
}

function music(name: string, category: string, seconds: number, rate: number): StereoSound {
  const rnd = random(name)
  const options = PROGRESSIONS[category]
  const chords = options[Math.floor(rnd() * options.length)]
  const styles: Record<string, Style> = {
    Upbeat: { bpm: 116 + Math.floor(rnd() * 14), root: 48 + Math.floor(rnd() * 5), drums: 1, bright: 0.8, lead: 1, pads: 0.6, swing: 0 },
    Chill: { bpm: 74 + Math.floor(rnd() * 12), root: 46 + Math.floor(rnd() * 6), drums: 0.65, bright: 0.25, lead: 0.7, pads: 0.9, swing: 0.16, crackle: 0.012 },
    Cinematic: { bpm: 68 + Math.floor(rnd() * 12), root: 45 + Math.floor(rnd() * 5), drums: 0.5, bright: 0.4, lead: 0.5, pads: 1.4, swing: 0 },
    Corporate: { bpm: 104 + Math.floor(rnd() * 12), root: 48 + Math.floor(rnd() * 5), drums: 0.6, bright: 0.6, lead: 0.9, pads: 0.8, swing: 0 }
  }
  const st = styles[category]
  const beat = 60 / st.bpm
  const bar = beat * 4
  const LOOP = 8 * bar
  const layer = () => new Mix(rate, LOOP, true)
  const layers = { pads: layer(), bass: layer(), drums: layer(), lead: layer() }

  // One melody motif per song, answered with a variation in every fourth bar.
  const scale = category === 'Cinematic' ? [0, 2, 3, 5, 7, 8, 10] : [0, 2, 4, 7, 9]
  const motif = Array.from({ length: 8 }, () => ({ step: Math.floor(rnd() * scale.length), play: rnd() < 0.68, up: rnd() < 0.3 }))
  for (let b = 0; b < 8; b++) {
    const chord = chords[b % 4]
    const t0 = b * bar
    const at = (eighth: number) => t0 + eighth * (beat / 2) + (eighth % 2 ? st.swing * beat : 0)
    chord.forEach((n, i) => pad(layers.pads, t0, st.root + 12 + n, bar, 0.05 * st.pads, (i - 1) * 0.45))
    if (category === 'Cinematic') {
      bass(layers.bass, t0, st.root - 12 + chord[0], bar, 0.28)
      if (b % 2 === 0) kick(layers.drums, t0, 0.9 * st.drums)
      kick(layers.drums, at(7), 0.4 * st.drums)
      for (let e = 0; e < 8; e++) pluck(layers.lead, at(e), st.root + 12 + chord[e % chord.length] + (e > 3 ? 12 : 0), beat, 0.07 * st.lead, e % 2 ? 0.4 : -0.4, st.bright)
      continue
    }
    for (const e of category === 'Chill' ? [0, 3, 4] : [0, 2, 3, 5, 6]) bass(layers.bass, at(e), st.root - 12 + chord[0], beat * 0.48, 0.24)
    // Drums: kick on 1 and 3 (every beat when upbeat), snare on 2 and 4, hats on eighths.
    for (let q = 0; q < 4; q++) {
      if (category === 'Upbeat' || q % 2 === 0) kick(layers.drums, t0 + q * beat, 0.6 * st.drums)
      if (q % 2 === 1) noiseHit(layers.drums, t0 + q * beat, 0.22, 0.28 * st.drums, 0.05, 0.06, 1200, rnd)
    }
    for (let e = 0; e < 8; e++) {
      noiseHit(layers.drums, at(e), 0.06, (e % 2 ? 0.13 : 0.08) * st.drums, 0.3, 0.018, 6500, rnd)
      const m = motif[e]
      const answer = b % 4 === 3 ? 2 : 0
      if (m.play) pluck(layers.lead, at(e), st.root + 24 + scale[(m.step + answer) % scale.length] + (m.up ? 12 : 0), beat * 1.2, 0.11 * st.lead, e % 2 ? 0.35 : -0.35, st.bright)
      if (category !== 'Chill' && e % 2 === 1) for (const n of chord) pluck(layers.lead, at(e), st.root + 12 + n, beat * 0.4, 0.045, -0.2, st.bright)
    }
  }

  // Arrangement: an intro where the rhythm enters halfway, the full song with a breakdown, an outro.
  const total = Math.round(seconds * rate)
  const out: StereoSound = { left: new Float32Array(total), right: new Float32Array(total) }
  const loopLen = layers.pads.left.length
  const loops = Math.max(1, Math.ceil(total / loopLen))
  for (let k = 0; k < loops; k++) {
    const first = k === 0 && loops > 2
    const last = k === loops - 1 && loops > 2
    const middle = loops > 4 && k === Math.floor(loops / 2)
    const level = { pads: 1, bass: middle ? 0 : 1, drums: last || middle ? 0 : 1, lead: last ? 0.5 : middle ? 0.8 : 1 }
    for (const id of ['pads', 'bass', 'drums', 'lead'] as const) {
      const g = level[id]
      if (g === 0) continue
      for (let i = first && (id === 'drums' || id === 'bass') ? loopLen >> 1 : 0; i < loopLen; i++) {
        const j = k * loopLen + i
        if (j >= total) break
        out.left[j] += layers[id].left[i] * g
        out.right[j] += layers[id].right[i] * g
      }
    }
  }
  if (st.crackle) {
    for (let i = 0; i < total; i++) {
      const c = (rnd() - 0.5) * st.crackle * (rnd() < 0.0004 ? 8 : 0.15)
      out.left[i] += c
      out.right[i] += c
    }
  }
  fadeEnd(out, Math.round(rate * 3))
  return out
}

function fadeEnd(s: StereoSound, n: number): void {
  const len = s.left.length
  const k = Math.min(len, n)
  for (let i = 0; i < k; i++) {
    s.left[len - 1 - i] *= i / k
    s.right[len - 1 - i] *= i / k
  }
}

// ------------------------------------------------------------ sound effects

type Curve = (p: number) => number

/** Noise through a moving band-pass: the base of whooshes, wind, rain and waves. `pan` runs −1..1. */
function sweptNoise(m: Mix, t: number, dur: number, rnd: () => number, freq: Curve, amp: Curve, pan: Curve, q: number): void {
  const start = Math.round(t * m.rate)
  const n = Math.round(dur * m.rate)
  const low = [0, 0]
  const band = [0, 0]
  for (let i = 0; i < n && start + i < m.left.length; i++) {
    const p = i / n
    // Chamberlin state-variable filter, one per channel.
    const f = 2 * Math.sin((Math.PI * Math.min(freq(p), m.rate / 7)) / m.rate)
    for (let ch = 0; ch < 2; ch++) {
      low[ch] += f * band[ch]
      band[ch] += f * (rnd() * 2 - 1 - low[ch] - q * band[ch])
    }
    const a = amp(p)
    const k = pan(p)
    m.left[start + i] += band[0] * a * Math.min(1, 1 - k)
    m.right[start + i] += band[1] * a * Math.min(1, 1 + k)
  }
}

const bell = (p: number, at: number, w: number): number => Math.exp(-Math.pow((p - at) / w, 2))

const EFFECTS: Record<string, (m: Mix, seconds: number, rnd: () => number) => void> = {
  'Air Whoosh': (m, d, rnd) => sweptNoise(m, 0, d, rnd, (p) => 300 + 2200 * bell(p, 0.45, 0.2), (p) => 0.9 * bell(p, 0.45, 0.18), (p) => p * 2 - 1, 0.5),
  'Fast Swipe': (m, _d, rnd) => sweptNoise(m, 0, 0.7, rnd, (p) => 900 + 4500 * p, (p) => 0.9 * bell(p, 0.35, 0.16), (p) => 1 - p * 2, 0.4),
  'Reverse Swell': (m, d, rnd) => {
    sweptNoise(m, 0, d, rnd, (p) => 400 + 3500 * p * p, (p) => 0.9 * Math.pow(p, 3) * Math.min(1, (1 - p) * 40), () => 0, 0.6)
    for (const n of [57, 64, 69]) m.add(0, d, 0, (s) => 0.08 * Math.pow(s / d, 3) * Math.min(1, (d - s) * 20) * Math.sin(TAU * midi(n) * s))
  },
  'Deep Hit': (m, _d, rnd) => {
    kick(m, 0.02, 1)
    m.add(0.02, 2.8, 0, (s) => 0.7 * Math.exp(-s * 1.6) * Math.sin(TAU * (38 * s - (20 / 6) * Math.exp(-s * 6))) * Math.min(1, s * 200))
    noiseHit(m, 0.02, 0.3, 0.25, 0, 0.05, 400, rnd)
  },
  'Metal Clang': (m, _d, rnd) => {
    const partials: [number, number][] = [[1, 1], [2.76, 0.7], [5.4, 0.5], [8.93, 0.3], [3.31, 0.35]]
    for (const [r, a] of partials) m.add(0.01, 2.8, (r % 1) - 0.5, (s) => 0.3 * a * Math.exp(-s * (1.2 + r * 0.6)) * Math.sin(TAU * 310 * r * s) * Math.min(1, s * 900))
    noiseHit(m, 0.01, 0.08, 0.4, 0, 0.012, 2500, rnd)
  },
  'Cinematic Boom': (m, _d, rnd) => {
    m.add(0, 3, 0, (s) => 0.95 * Math.exp(-s * 1.2) * Math.tanh(2 * Math.sin(TAU * (30 * s - 9 * Math.exp(-s * 5)))) * Math.min(1, s * 150))
    sweptNoise(m, 0, 3, rnd, (p) => 1500 * Math.exp(-p * 6) + 80, (p) => 0.55 * Math.exp(-p * 5), () => 0, 0.9)
  },
  'Soft Click': (m, _d, rnd) => {
    m.add(0.01, 0.06, 0, (s) => 0.5 * Math.exp(-s * 160) * Math.sin(TAU * 1900 * s))
    noiseHit(m, 0.01, 0.02, 0.15, 0, 0.004, 3000, rnd)
  },
  'Notification Pop': (m) => {
    for (const [t, n] of [[0.01, 76], [0.11, 83]]) m.add(t, 0.6, 0, (s) => 0.35 * Math.exp(-s * 9) * (Math.sin(TAU * midi(n) * s) + 0.25 * Math.sin(TAU * midi(n) * 2 * s)) * Math.min(1, s * 400))
  },
  'Typing Burst': (m, d, rnd) => {
    for (let t = 0.02; t < d - 0.08; t += 0.055 + rnd() * 0.07) {
      noiseHit(m, t, 0.03, 0.3 + rnd() * 0.2, rnd() - 0.5, 0.006, 1500 + rnd() * 1500, rnd)
      const f = 380 + 120 * rnd()
      m.add(t, 0.03, 0, (s) => 0.12 * Math.exp(-s * 180) * Math.sin(TAU * f * s))
    }
  },
  'Forest Birds': (m, d, rnd) => {
    sweptNoise(m, 0, d, rnd, () => 700, (p) => 0.035 * (1 + 0.5 * Math.sin(p * 40)), () => 0, 1.2)
    for (let t = 0.4; t < d - 1.5; t += 0.5 + rnd() * 1.6) {
      const base = 2300 + rnd() * 2200
      const pan = rnd() * 1.6 - 0.8
      const notes = 2 + Math.floor(rnd() * 5)
      const vol = 0.05 + rnd() * 0.11
      const bend = rnd() < 0.5 ? 1 : -1
      for (let k = 0; k < notes; k++) m.add(t + k * 0.13, 0.1, pan, (s) => vol * Math.sin(Math.PI * Math.min(1, s / 0.1)) * Math.sin(TAU * (base * s + bend * 5200 * s * s) + 2.2 * Math.sin(TAU * 38 * s)))
    }
  },
  'Light Rain': (m, d, rnd) => {
    sweptNoise(m, 0, d, rnd, () => 5200, () => 0.16, () => 0, 1.6)
    sweptNoise(m, 0, d, rnd, () => 900, () => 0.05, () => 0, 1.4)
    for (let t = 0; t < d - 0.1; t += rnd() * 0.05) {
      const f = 1400 + rnd() * 2600
      const v = rnd() * 0.05
      m.add(t, 0.03, rnd() * 2 - 1, (s) => v * Math.exp(-s * 190) * Math.sin(TAU * f * s))
    }
  },
  'Ocean Waves': (m, d, rnd) => {
    const LENGTH = 8
    for (let t = -3; t < d; t += 5.5 + rnd() * 2) {
      const from = Math.max(0, t)
      const cut = (from - t) / LENGTH
      const lean = rnd() - 0.5
      const at = (p: number) => cut + p * (1 - cut)
      sweptNoise(m, from, LENGTH * (1 - cut), rnd, (p) => 300 + 1700 * bell(at(p), 0.42, 0.2), (p) => 0.42 * bell(at(p), 0.45, 0.22), () => lean, 1.1)
    }
  }
}

export const canRenderSound = (name: string, category: string): boolean => category in PROGRESSIONS || name in EFFECTS

/** Renders a library sound, with its peak at about −3 dB (−9 dB for nature beds). */
export function renderSound(name: string, category: string, seconds: number, rate = 48000): StereoSound {
  let s: StereoSound
  if (category in PROGRESSIONS) s = music(name, category, seconds, rate)
  else {
    const fx = EFFECTS[name]
    if (!fx) throw new Error(`Unknown sound: ${name}`)
    const m = new Mix(rate, seconds)
    fx(m, seconds, random(name))
    s = m
    // Ambient beds fade in and out; short effects only need a clean end.
    const bed = seconds > 10
    fadeEnd(s, Math.round(rate * (bed ? 1 : 0.02)))
    if (bed) {
      for (let i = 0; i < rate; i++) {
        s.left[i] *= i / rate
        s.right[i] *= i / rate
      }
    }
  }
  let peak = 0
  for (let i = 0; i < s.left.length; i++) peak = Math.max(peak, Math.abs(s.left[i]), Math.abs(s.right[i]))
  const g = peak > 0 ? (category === 'Nature' ? 0.35 : 0.7) / peak : 0
  for (let i = 0; i < s.left.length; i++) {
    s.left[i] *= g
    s.right[i] *= g
  }
  return { left: s.left, right: s.right }
}

/** A 16-bit stereo WAV file. */
export function encodeWav(s: StereoSound, rate: number): ArrayBuffer {
  const n = s.left.length
  const buf = new ArrayBuffer(44 + n * 4)
  const v = new DataView(buf)
  const text = (at: number, t: string) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF')
  v.setUint32(4, 36 + n * 4, true)
  text(8, 'WAVEfmt ')
  v.setUint32(16, 16, true)
  v.setUint16(20, 1, true)
  v.setUint16(22, 2, true)
  v.setUint32(24, rate, true)
  v.setUint32(28, rate * 4, true)
  v.setUint16(32, 4, true)
  v.setUint16(34, 16, true)
  text(36, 'data')
  v.setUint32(40, n * 4, true)
  const out = new Int16Array(buf, 44)
  for (let i = 0; i < n; i++) {
    out[i * 2] = Math.max(-1, Math.min(1, s.left[i])) * 32767
    out[i * 2 + 1] = Math.max(-1, Math.min(1, s.right[i])) * 32767
  }
  return buf
}
