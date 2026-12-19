import type { MediaAsset, Sequence } from '@shared/project'
import { audibleClips, planClipPieces, type AudioPiece } from '@engine/playback'
import { sourceAt } from '@engine/speed'
import { buildMix, type Meter, type MixGraph } from './audioGraph'
import { clipAudio, clipSpeech } from './audioVariants'

/**
 * Web Audio playback for the preview.
 *
 * Each media file's audio is conformed by FFmpeg to raw 48 kHz s16le PCM
 * (made on import). The engine streams it in 2-second chunks with
 * HTTP range requests, turns each chunk into an AudioBuffer (reversed copies
 * for reversed clips) and schedules AudioBufferSourceNodes at exact
 * AudioContext times, a little ahead of the playhead. Because the transport's
 * clock *is* this AudioContext's output clock, the picture follows the sound,
 * never the other way round.
 *
 * Graph: source → the mix (audioGraph.ts, shared with the export) → session bus → monitor volume → speakers.
 * A new session bus is made for every start/reschedule so stopping is a 10 ms fade, not a click.
 */

export const CHUNK_SECONDS = 2
/** How far ahead (in context seconds) audio is scheduled. */
const LOOKAHEAD = 1.5
/** Decoded audio kept in memory (Float32 samples). */
const CACHE_BYTES = 96 * 1024 * 1024

type Audio = NonNullable<MediaAsset['audio']>

interface CacheEntry {
  promise: Promise<AudioBuffer>
  bytes: number
}

export class ChunkCache {
  private entries = new Map<string, CacheEntry>()
  private bytes = 0

  get(ctx: BaseAudioContext, audio: Audio, chunk: number, reversed: boolean): Promise<AudioBuffer> {
    const key = `${audio.url}|${chunk}|${reversed ? 'r' : 'f'}`
    const hit = this.entries.get(key)
    if (hit) {
      // Refresh LRU order.
      this.entries.delete(key)
      this.entries.set(key, hit)
      return hit.promise
    }
    const promise = reversed ? this.get(ctx, audio, chunk, false).then((b) => reverseBuffer(ctx, b)) : loadChunk(ctx, audio, chunk)
    const frames = Math.min(CHUNK_SECONDS * audio.sampleRate, audio.frames - chunk * CHUNK_SECONDS * audio.sampleRate)
    const entry = { promise, bytes: Math.max(0, frames) * audio.channels * 4 }
    this.entries.set(key, entry)
    this.bytes += entry.bytes
    // A failed load is forgotten so the next attempt retries.
    promise.catch(() => {
      if (this.entries.get(key) === entry) {
        this.entries.delete(key)
        this.bytes -= entry.bytes
      }
    })
    while (this.bytes > CACHE_BYTES && this.entries.size > 1) {
      const [oldKey, old] = this.entries.entries().next().value as [string, CacheEntry]
      this.entries.delete(oldKey)
      this.bytes -= old.bytes
    }
    return promise
  }

  forget(urls: Set<string>): void {
    for (const [key, e] of this.entries) {
      if (urls.has(key.slice(0, key.indexOf('|')))) {
        this.entries.delete(key)
        this.bytes -= e.bytes
      }
    }
  }
}

async function loadChunk(ctx: BaseAudioContext, audio: Audio, chunk: number): Promise<AudioBuffer> {
  const frameBytes = 2 * audio.channels
  const first = chunk * CHUNK_SECONDS * audio.sampleRate
  const last = Math.min(audio.frames, first + CHUNK_SECONDS * audio.sampleRate)
  if (last <= first) throw new Error('chunk past end of audio')
  const res = await fetch(audio.url, { headers: { Range: `bytes=${first * frameBytes}-${last * frameBytes - 1}` } })
  if (!res.ok) throw new Error(`audio chunk ${chunk}: HTTP ${res.status}`)
  const pcm = new Int16Array(await res.arrayBuffer())
  const frames = Math.floor(pcm.length / audio.channels)
  const buffer = ctx.createBuffer(audio.channels, Math.max(1, frames), audio.sampleRate)
  for (let ch = 0; ch < audio.channels; ch++) {
    const out = buffer.getChannelData(ch)
    for (let i = 0, j = ch; i < frames; i++, j += audio.channels) out[i] = pcm[j] / 32768
  }
  return buffer
}

function reverseBuffer(ctx: BaseAudioContext, src: AudioBuffer): AudioBuffer {
  const out = ctx.createBuffer(src.numberOfChannels, src.length, src.sampleRate)
  for (let ch = 0; ch < src.numberOfChannels; ch++) {
    const a = src.getChannelData(ch)
    const b = out.getChannelData(ch)
    for (let i = 0, j = a.length - 1; i < a.length; i++, j--) b[i] = a[j]
  }
  return out
}

/** Plays a piece at its speed, following a speed ramp step by step. `at` is when it starts (context time). */
export function setRate(src: AudioBufferSourceNode, piece: AudioPiece, rate: number, at: number, toCtx: (t: number) => number): void {
  const p = src.playbackRate
  let first = piece.speeds[0][1]
  for (const [t, v] of piece.speeds) if (toCtx(t) <= at + 1e-6) first = v
  p.value = first * rate
  if (piece.speeds.length === 1) return
  p.setValueAtTime(first * rate, at)
  for (const [t, v] of piece.speeds) if (toCtx(t) > at + 1e-6) p.setValueAtTime(v * rate, toCtx(t))
}

interface Session {
  bus: GainNode
  /** Context time at which `anchorTimeline` is heard. */
  anchorCtx: number
  anchorTimeline: number
  rate: number
  /** Timeline time playback started from (pieces are planned from here). */
  from: number
  /** Timeline time playback stops at (out point / end). */
  end: number
  seq: Sequence
  media: Map<string, MediaAsset>
  scheduled: Set<string>
  sources: Set<AudioBufferSourceNode>
  mix: MixGraph
}

export interface StartOptions {
  seq: Sequence
  media: MediaAsset[]
  /** Timeline time to start from. */
  from: number
  /** Context time at which `from` should be heard. */
  at: number
  /** Timeline seconds per second (only forward rates play audio). */
  rate: number
  end: number
}

export class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private analyser: AnalyserNode | null = null
  private session: Session | null = null
  private cache = new ChunkCache()
  private meters = new Map<string, Meter & { split: ChannelSplitterNode }>()
  private levelBuf: Float32Array<ArrayBuffer> | null = null
  /** Set when the device/context failed: the transport then uses the system clock. */
  failed = false

  /** Creates (or resumes) the AudioContext. Safe to call often. */
  context(): AudioContext | null {
    if (this.failed) return null
    if (!this.ctx) {
      try {
        this.ctx = new AudioContext({ latencyHint: 'interactive' })
        this.master = this.ctx.createGain()
        this.analyser = this.ctx.createAnalyser()
        this.analyser.fftSize = 2048
        this.master.connect(this.analyser)
        this.analyser.connect(this.ctx.destination)
      } catch (err) {
        console.warn('[audio] Web Audio unavailable, preview will be silent:', err)
        this.failed = true
        return null
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined)
    return this.ctx
  }

  get running(): boolean {
    return this.ctx?.state === 'running'
  }

  /** The context time of the sample currently leaving the speakers. */
  outputTime(): number {
    const ctx = this.ctx!
    const ts = ctx.getOutputTimestamp?.()
    if (ts && ts.contextTime && ts.performanceTime) return ts.contextTime + (performance.now() - ts.performanceTime) / 1000
    return ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0)
  }

  /** The context time of `perfMs` (a performance.now() timestamp) at the speakers. */
  outputTimeAt(perfMs: number): number {
    return this.outputTime() + (perfMs - performance.now()) / 1000
  }

  setVolume(volume: number): void {
    if (!this.ctx || !this.master) return
    this.master.gain.setTargetAtTime(volume, this.ctx.currentTime, 0.015)
  }

  /** Starts scheduling audio for a play session (replacing any current one). */
  start(o: StartOptions): void {
    this.stop()
    const ctx = this.context()
    if (!ctx || !this.master || o.rate <= 0) return
    const bus = ctx.createGain()
    bus.connect(this.master)
    bus.connect(this.meterOf('master').split)
    const media = new Map(o.media.map((m) => [m.id, m]))
    const mix = buildMix(ctx, {
      seq: o.seq,
      from: o.from,
      toCtx: (t) => o.at + (t - o.from) / o.rate,
      speech: (c) => clipSpeech(c, c.mediaId ? media.get(c.mediaId) : undefined),
      meter: (id) => this.meterOf(id)
    })
    mix.output.connect(bus)
    this.session = {
      bus,
      anchorCtx: o.at,
      anchorTimeline: o.from,
      rate: o.rate,
      from: o.from,
      end: o.end,
      seq: o.seq,
      media,
      scheduled: new Set(),
      sources: new Set(),
      mix
    }
    this.schedule()
  }

  /**
   * After an edit while playing: drop what is scheduled and plan again from
   * slightly ahead of now on the same clock, so the change is heard at once.
   */
  reschedule(seq: Sequence, media: MediaAsset[]): void {
    const s = this.session
    const ctx = this.ctx
    if (!s || !ctx) return
    const at = ctx.currentTime + 0.03
    const from = s.anchorTimeline + Math.max(0, at - s.anchorCtx) * s.rate
    // (from, at) lies on the same timeline↔clock line as the old anchor, so the clock is unchanged.
    this.start({ seq, media, from, at: Math.max(at, s.anchorCtx), rate: s.rate, end: s.end })
  }

  stop(): void {
    const s = this.session
    this.session = null
    if (!s || !this.ctx) return
    const now = this.ctx.currentTime
    s.bus.gain.setValueAtTime(s.bus.gain.value, now)
    s.bus.gain.linearRampToValueAtTime(0, now + 0.01)
    for (const src of s.sources) {
      try {
        src.stop(now + 0.012)
      } catch {
        // already stopped
      }
    }
    setTimeout(() => {
      s.mix.dispose()
      s.bus.disconnect()
    }, 60)
  }

  /** Called every frame while playing: schedules what starts within the lookahead window. */
  schedule(): void {
    const s = this.session
    const ctx = this.ctx
    if (!s || !ctx) return
    const nowT = s.anchorTimeline + Math.max(0, ctx.currentTime - s.anchorCtx) * s.rate
    const horizon = nowT + LOOKAHEAD * s.rate
    for (const clip of audibleClips(s.seq)) {
      if (clip.start >= horizon || clip.start + clip.duration <= nowT) continue
      const asset = clip.mediaId ? s.media.get(clip.mediaId) : undefined
      const audio = clipAudio(clip, asset)
      if (!audio) continue // conformed audio not ready yet (or no audio stream)
      const pieces = planClipPieces(clip, s.from, s.end, CHUNK_SECONDS, audio.frames / audio.sampleRate)
      for (const piece of pieces) {
        if (piece.when >= horizon) break
        const key = `${clip.id}:${piece.chunk}`
        if (s.scheduled.has(key)) continue
        s.scheduled.add(key)
        const node = s.mix.clipInput(clip)
        this.cache
          .get(ctx, audio, piece.chunk, piece.reversed)
          .then((buffer) => {
            if (this.session !== s) return
            let when = s.anchorCtx + (piece.when - s.anchorTimeline) / s.rate
            let offset = piece.offset
            let duration = piece.duration
            const earliest = ctx.currentTime + 0.005
            if (when < earliest) {
              // Arrived late (first chunk, slow disk): join in where the timeline is now.
              const now = s.anchorTimeline + (earliest - s.anchorCtx) * s.rate
              const late = Math.abs(sourceAt(clip, now - clip.start) - sourceAt(clip, piece.when - clip.start))
              offset += late
              duration -= late
              when = earliest
            }
            if (duration <= 0.001) return
            const src = ctx.createBufferSource()
            src.buffer = buffer
            setRate(src, piece, s.rate, when, (t) => s.anchorCtx + (t - s.anchorTimeline) / s.rate)
            src.connect(node)
            src.onended = () => s.sources.delete(src)
            s.sources.add(src)
            src.start(when, Math.max(0, offset), duration)
          })
          .catch((err) => console.warn(`[audio] could not load audio for "${clip.name}":`, err))
      }
    }
  }

  /** Starts loading the chunks at timeline time `t` so the next play starts instantly. */
  prefetch(seq: Sequence, media: MediaAsset[], t: number): void {
    const ctx = this.context()
    if (!ctx) return
    const byId = new Map(media.map((m) => [m.id, m]))
    for (const clip of audibleClips(seq)) {
      if (t < clip.start || t >= clip.start + clip.duration) continue
      const audio = clipAudio(clip, clip.mediaId ? byId.get(clip.mediaId) : undefined)
      if (!audio) continue
      const [piece] = planClipPieces(clip, t, t + 0.1, CHUNK_SECONDS, audio.frames / audio.sampleRate)
      if (piece) this.cache.get(ctx, audio, piece.chunk, piece.reversed).catch(() => undefined)
    }
  }

  forget(urls: string[]): void {
    this.cache.forget(new Set(urls))
  }

  /** Stereo analysers of a track (or 'master'), kept across play sessions so meters fall smoothly. */
  private meterOf(id: string): Meter & { split: ChannelSplitterNode } {
    let m = this.meters.get(id)
    if (!m) {
      const ctx = this.ctx!
      const split = ctx.createChannelSplitter(2)
      const make = (ch: number) => {
        const a = ctx.createAnalyser()
        a.fftSize = 1024
        split.connect(a, ch)
        return a
      }
      m = { split, l: make(0), r: make(1) }
      this.meters.set(id, m)
    }
    return m
  }

  /** Peak level [left, right] (0..1+) of a track, or of 'master' (the mix before the preview volume). */
  peak(id: string): [number, number] {
    const m = this.session && this.meters.get(id)
    if (!m) return [0, 0]
    const buf = new Float32Array(m.l.fftSize)
    const read = (a: AnalyserNode) => {
      a.getFloatTimeDomainData(buf)
      let p = 0
      for (const v of buf) p = Math.max(p, Math.abs(v))
      return p
    }
    return [read(m.l), read(m.r)]
  }

  /** RMS level of what is playing now (0..1), for meters and tests. */
  level(): number {
    if (!this.analyser) return 0
    this.levelBuf ??= new Float32Array(this.analyser.fftSize)
    this.analyser.getFloatTimeDomainData(this.levelBuf)
    let sum = 0
    for (const v of this.levelBuf) sum += v * v
    return Math.sqrt(sum / this.levelBuf.length)
  }

  info(): { state: string; sampleRate: number; outputLatency: number; baseLatency: number } {
    return {
      state: this.ctx?.state ?? (this.failed ? 'failed' : 'not started'),
      sampleRate: this.ctx?.sampleRate ?? 0,
      outputLatency: this.ctx?.outputLatency ?? 0,
      baseLatency: this.ctx?.baseLatency ?? 0
    }
  }
}

export const audioEngine = new AudioEngine()
