import type { MediaAsset, Sequence } from '@shared/project'
import { audibleClips, planClipPieces } from '@engine/playback'
import { getBool } from '@engine/properties'
import { clipEnd } from '@engine/timeline'
import { loadPeaks } from '@renderer/lib/media'
import { ChunkCache, CHUNK_SECONDS, setRate } from './audioEngine'
import { buildMix } from './audioGraph'
import { clipAudioReady, clipSpeech } from './audioVariants'

/**
 * Renders the project's sound faster than real time with the same mixing
 * graph the preview plays. Used by compound clips and the export.
 */

export const MIX_RATE = 48000
/** Rendered piece by piece so long projects don't need gigabytes of memory. */
const PIECE = 20
/** Each piece starts this much early, so reverbs, echoes and compressors are already "running". */
const PREROLL = 3
/** The limiter delays sound by this many samples; they are cut off so the sound stays exactly in sync. */
const LATENCY = 288

export interface MixdownOptions {
  seq: Sequence
  media: MediaAsset[]
  from: number
  to: number
  signal?: AbortSignal
  onProgress?: (p: number) => void
  /** Receives interleaved stereo float samples, in order. */
  onSamples: (data: Float32Array<ArrayBuffer>) => Promise<void>
}

/** Renders from..to. Returns false (and calls nothing) when nothing can be heard. */
export async function renderMix(o: MixdownOptions): Promise<boolean> {
  const media = new Map(o.media.map((m) => [m.id, m]))
  const clips = audibleClips(o.seq).filter((c) => media.get(c.mediaId!)?.audio && c.start < o.to && clipEnd(c) > o.from)
  if (clips.length === 0) return false
  const cache = new ChunkCache()
  const audio = new Map(await Promise.all(clips.map(async (c) => [c.id, await clipAudioReady(c, media.get(c.mediaId!)!)] as const)))
  // Ducking needs to know where the voices speak.
  await Promise.all(clips.filter((c) => getBool(c, 'ducking')).map((c) => media.get(c.mediaId!)?.waveform && loadPeaks(media.get(c.mediaId!)!.waveform!.url)))

  for (let a = o.from; a < o.to - 1e-6; a += PIECE) {
    if (o.signal?.aborted) throw new DOMException('Canceled', 'AbortError')
    const b = Math.min(o.to, a + PIECE)
    const start = Math.max(0, a - PREROLL)
    const skip = Math.round((a - start) * MIX_RATE) + LATENCY
    const frames = Math.round((b - o.from) * MIX_RATE) - Math.round((a - o.from) * MIX_RATE)
    const ctx = new OfflineAudioContext(2, skip + frames, MIX_RATE)
    const toCtx = (t: number) => t - start
    const mix = buildMix(ctx, { seq: o.seq, from: start, toCtx, speech: (c) => clipSpeech(c, media.get(c.mediaId!)) })
    mix.output.connect(ctx.destination)
    for (const clip of clips) {
      const src = audio.get(clip.id)
      if (!src || clip.start >= b + 0.1 || clipEnd(clip) <= start) continue
      for (const piece of planClipPieces(clip, start, b + 0.1, CHUNK_SECONDS, src.frames / src.sampleRate)) {
        const node = ctx.createBufferSource()
        node.buffer = await cache.get(ctx, src, piece.chunk, piece.reversed)
        const at = Math.max(0, toCtx(piece.when))
        setRate(node, piece, 1, at, toCtx)
        node.connect(mix.clipInput(clip))
        node.start(at, piece.offset, piece.duration)
      }
    }
    const out = await ctx.startRendering()
    mix.dispose()
    const l = out.getChannelData(0)
    const r = out.getChannelData(1)
    const data = new Float32Array(frames * 2)
    for (let i = 0; i < frames; i++) {
      data[i * 2] = l[skip + i]
      data[i * 2 + 1] = r[skip + i]
    }
    await o.onSamples(data)
    o.onProgress?.((b - o.from) / (o.to - o.from))
  }
  return true
}

/** Renders into a temporary file of the main process. Returns its id, or null when there is no sound. */
export async function mixToFile(o: Omit<MixdownOptions, 'onSamples'>): Promise<string | null> {
  const id = await window.filmflora.mix.begin()
  try {
    const heard = await renderMix({ ...o, onSamples: (d) => window.filmflora.mix.chunk(id, d.buffer) })
    if (heard) return id
  } catch (err) {
    await window.filmflora.mix.cancel(id)
    throw err
  }
  await window.filmflora.mix.cancel(id)
  return null
}
