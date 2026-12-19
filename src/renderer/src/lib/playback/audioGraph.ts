import type { Clip, Sequence } from '@shared/project'
import { curveAutomation, duckCurve, liveTracks, trackGain, trackPan, type Span } from '@engine/audio/mix'
import { dbToGain, gainAutomation, panAutomation, type GainPoint } from '@engine/playback'
import { getStr } from '@engine/properties'

/**
 * Builds the mixing graph for a sequence on any audio context: the live one
 * for the preview, an offline one for the export. One piece of code, so what
 * you hear is what is rendered.
 *
 *   clip sound → equalizer → voice effect → volume & fades → balance
 *     → track: ducking → level → balance → (meters)
 *       → master level → limiter → output
 */

type Chain = { input: AudioNode; output: AudioNode }

const biquad = (ctx: BaseAudioContext, type: BiquadFilterType, frequency: number, gain = 0, Q = 0.8): BiquadFilterNode => {
  const n = ctx.createBiquadFilter()
  n.type = type
  n.frequency.value = frequency
  n.gain.value = gain
  n.Q.value = Q
  return n
}
const series = (...nodes: AudioNode[]): Chain => {
  nodes.reduce((a, b) => (a.connect(b), b))
  return { input: nodes[0], output: nodes[nodes.length - 1] }
}

function equalizer(ctx: BaseAudioContext, preset: string): Chain | null {
  const f = (type: BiquadFilterType, hz: number, gain = 0, q?: number) => biquad(ctx, type, hz, gain, q)
  switch (preset) {
    case 'Voice Clarity':
      return series(f('highpass', 90), f('peaking', 250, -3, 1), f('peaking', 3200, 4.5, 0.9), f('highshelf', 9000, 2))
    case 'Bass Boost':
      return series(f('lowshelf', 110, 7), f('peaking', 320, -2, 1))
    case 'Treble Lift':
      return series(f('highshelf', 5000, 6))
    case 'Podcast': {
      const c = ctx.createDynamicsCompressor()
      c.threshold.value = -22
      c.ratio.value = 3.5
      c.attack.value = 0.006
      c.release.value = 0.18
      return series(f('highpass', 80), f('lowshelf', 150, 2.5), f('peaking', 400, -2.5, 1.1), f('peaking', 3500, 3, 1), c)
    }
    case 'Warm Radio':
      return series(f('lowshelf', 200, 4), f('peaking', 1200, -1.5, 0.7), f('highshelf', 6500, -5))
    case 'Telephone':
      return series(f('highpass', 350, 0, 0.9), f('peaking', 1700, 5, 1), f('lowpass', 3300, 0, 0.9))
    default:
      return null
  }
}

function distortion(ctx: BaseAudioContext, amount: number): WaveShaperNode {
  const n = ctx.createWaveShaper()
  n.curve = Float32Array.from({ length: 1024 }, (_, i) => {
    const x = (i / 1023) * 2 - 1
    return Math.tanh(x * amount) / Math.tanh(amount)
  })
  n.oversample = '2x'
  return n
}

/** A synthetic hall: decaying stereo noise (always the same, so renders are repeatable). */
function hall(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const b = ctx.createBuffer(2, Math.round(seconds * ctx.sampleRate), ctx.sampleRate)
  for (let ch = 0; ch < 2; ch++) {
    const d = b.getChannelData(ch)
    let seed = 1234 + ch * 777
    let smooth = 0
    for (let i = 0; i < d.length; i++) {
      seed = (seed * 16807) % 2147483647
      const t = i / d.length
      // High frequencies die first, as in a real room.
      const k = 0.65 * (1 - t) + 0.05
      smooth += ((seed / 2147483647) * 2 - 1 - smooth) * k
      d[i] = smooth * Math.pow(1 - t, 3) * (i < 600 ? i / 600 : 1)
    }
  }
  return b
}

function wetDry(ctx: BaseAudioContext, effect: AudioNode, wet: number, dry: number): Chain {
  const input = ctx.createGain()
  const output = ctx.createGain()
  const w = ctx.createGain()
  const d = ctx.createGain()
  w.gain.value = wet
  d.gain.value = dry
  input.connect(effect)
  effect.connect(w)
  w.connect(output)
  input.connect(d)
  d.connect(output)
  return { input, output }
}

/** The voice presets' sound beyond pitch (pitch is part of the audio variant, see audioVariants.ts). */
function voice(ctx: BaseAudioContext, preset: string, started: AudioScheduledSourceNode[]): Chain | null {
  switch (preset) {
    case 'Deep':
      return series(biquad(ctx, 'lowshelf', 180, 4), biquad(ctx, 'highshelf', 6000, -2))
    case 'Bright':
      return series(biquad(ctx, 'highpass', 130), biquad(ctx, 'highshelf', 4500, 4))
    case 'Chipmunk':
      return series(biquad(ctx, 'highpass', 200))
    case 'Robot': {
      // Ring modulation plus a short comb gives the metallic, monotone character.
      const ring = ctx.createGain()
      ring.gain.value = 0
      const osc = ctx.createOscillator()
      osc.frequency.value = 55
      osc.connect(ring.gain)
      osc.start()
      started.push(osc)
      const comb = ctx.createDelay(0.1)
      comb.delayTime.value = 0.011
      const back = ctx.createGain()
      back.gain.value = 0.55
      comb.connect(back)
      back.connect(comb)
      const a = wetDry(ctx, ring, 1.1, 0.25)
      const b = wetDry(ctx, comb, 0.7, 0.7)
      a.output.connect(b.input)
      return { input: a.input, output: b.output }
    }
    case 'Echo Hall': {
      const conv = ctx.createConvolver()
      conv.buffer = hall(ctx, 2.4)
      const echo = ctx.createDelay(1)
      echo.delayTime.value = 0.28
      const back = ctx.createGain()
      back.gain.value = 0.35
      echo.connect(back)
      back.connect(echo)
      const a = wetDry(ctx, echo, 0.35, 1)
      const b = wetDry(ctx, conv, 0.8, 0.8)
      a.output.connect(b.input)
      return { input: a.input, output: b.output }
    }
    case 'Walkie-Talkie':
      return series(biquad(ctx, 'highpass', 500, 0, 1), biquad(ctx, 'lowpass', 2800, 0, 1), distortion(ctx, 6), biquad(ctx, 'peaking', 1500, 4, 1.4), biquad(ctx, 'lowpass', 3400))
    case 'Megaphone':
      return series(biquad(ctx, 'highpass', 420, 0, 0.8), biquad(ctx, 'peaking', 1300, 8, 1.2), distortion(ctx, 3), biquad(ctx, 'lowpass', 4500))
    case 'Underwater':
      return series(biquad(ctx, 'lowpass', 480, 0, 2.2), biquad(ctx, 'peaking', 220, 5, 1.2))
    default:
      return null
  }
}

export interface Meter {
  l: AnalyserNode
  r: AnalyserNode
}

export interface MixGraph {
  /** Where a clip's sound goes in. Made on first use, with the clip's effects and automation. */
  clipInput(clip: Clip): AudioNode
  output: AudioNode
  /** Stops oscillators and disconnects everything. */
  dispose(): void
}

export interface MixOptions {
  seq: Sequence
  /** Timeline time automation starts from. */
  from: number
  /** Context time of a timeline time. */
  toCtx(t: number): number
  /** Parts of a ducking clip that contain sound, if known. */
  speech(clip: Clip): Span[] | undefined
  /** Level meters to feed, by track id. */
  meter?(trackId: string): Meter | undefined
}

export function buildMix(ctx: BaseAudioContext, o: MixOptions): MixGraph {
  const nodes: AudioNode[] = []
  const started: AudioScheduledSourceNode[] = []
  const track = <T extends AudioNode>(n: T): T => (nodes.push(n), n)
  const automate = (param: AudioParam, points: readonly GainPoint[], scale = 1) => {
    for (const p of points) {
      const at = Math.max(ctx.currentTime, o.toCtx(p.time))
      if (p.kind === 'set') param.setValueAtTime(p.value * scale, at)
      else param.linearRampToValueAtTime(p.value * scale, at)
    }
  }

  // Catches peaks above full scale when loud tracks add up; transparent below.
  const limiter = track(ctx.createDynamicsCompressor())
  limiter.threshold.value = -1.5
  limiter.knee.value = 0
  limiter.ratio.value = 20
  limiter.attack.value = 0.002
  limiter.release.value = 0.12
  // The compressor node adds make-up gain of its own: undo it so quiet mixes keep their level.
  const undo = track(ctx.createGain())
  undo.gain.value = Math.pow(1 / Math.pow(10, (-1.5 * (1 - 1 / 20)) / 20), -0.6)
  const master = track(ctx.createGain())
  master.gain.value = dbToGain(o.seq.masterVolume ?? 0)
  master.connect(limiter)
  limiter.connect(undo)

  const strips = new Map<string, AudioNode>()
  for (const t of liveTracks(o.seq)) {
    const input = track(ctx.createGain())
    const level = track(ctx.createGain())
    level.gain.value = trackGain(t)
    const pan = track(ctx.createStereoPanner())
    pan.pan.value = trackPan(t)
    const duck = duckCurve(o.seq, t.id, o.speech)
    if (duck.length) automate(input.gain, curveAutomation(duck, o.from))
    input.connect(level)
    level.connect(pan)
    pan.connect(master)
    const m = o.meter?.(t.id)
    if (m) {
      const split = track(ctx.createChannelSplitter(2))
      pan.connect(split)
      split.connect(m.l, 0)
      split.connect(m.r, 1)
    }
    strips.set(t.id, input)
  }

  const clips = new Map<string, AudioNode>()
  return {
    output: undo,
    clipInput(clip) {
      const hit = clips.get(clip.id)
      if (hit) return hit
      const gain = track(ctx.createGain())
      const pan = track(ctx.createStereoPanner())
      gain.connect(pan)
      const strip = strips.get(clip.trackId)
      if (strip) pan.connect(strip)
      automate(pan.pan, panAutomation(clip, o.from))
      automate(gain.gain, gainAutomation(clip, o.from))
      let input: AudioNode = gain
      for (const fx of [voice(ctx, getStr(clip, 'voiceChanger'), started), equalizer(ctx, getStr(clip, 'eqPreset'))]) {
        if (!fx) continue
        fx.output.connect(input)
        input = fx.input
        nodes.push(fx.input, fx.output)
      }
      clips.set(clip.id, input)
      return input
    },
    dispose() {
      for (const s of started) {
        try {
          s.stop()
        } catch {
          // never started or already stopped
        }
      }
      nodes.forEach((n) => n.disconnect())
    }
  }
}
