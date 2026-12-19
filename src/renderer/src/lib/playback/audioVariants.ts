import { create } from 'zustand'
import type { Clip, MediaAsset } from '@shared/project'
import { soundSpans } from '@engine/audio/analysis'
import { clipDenoise, clipPitch, type Span } from '@engine/audio/mix'
import { sourceTimeAt } from '@engine/playback'
import { localAt } from '@engine/speed'
import { cachedPeaks, loadPeaks } from '@renderer/lib/media'

/**
 * Processed copies of a clip's sound (denoised, pitch-shifted), made by the
 * main process on demand. Until a copy is ready the original plays.
 */

export type PlayAudio = NonNullable<MediaAsset['audio']>
interface Variant {
  status: 'working' | 'ready' | 'failed'
  audio?: PlayAudio
  error?: string
}

export const useVariants = create<{ map: Record<string, Variant> }>()(() => ({ map: {} }))

const keyOf = (mediaId: string, pitch: number, denoise: number) => `${mediaId}|${pitch}|${denoise}`
export const variantKey = (clip: Clip): string | null => {
  const pitch = clipPitch(clip)
  const denoise = clipDenoise(clip)
  return clip.mediaId && (pitch !== 0 || denoise > 0) ? keyOf(clip.mediaId, pitch, denoise) : null
}

const set = (key: string, v: Variant) => useVariants.setState((s) => ({ map: { ...s.map, [key]: v } }))
const running = new Map<string, Promise<PlayAudio>>()

function request(key: string, asset: MediaAsset, pitch: number, denoise: number): Promise<PlayAudio> {
  let p = running.get(key)
  if (!p) {
    set(key, { status: 'working' })
    p = window.filmflora.media.audioVariant(asset.id, { pitch, denoise })
    running.set(key, p)
    p.then(
      (audio) => set(key, { status: 'ready', audio }),
      (err: Error) => set(key, { status: 'failed', error: err.message })
    ).finally(() => running.delete(key))
  }
  return p
}

/** Waiting requests by clip: dragging a slider only processes the value it stops at. */
const waiting = new Map<string, { key: string; timer: number }>()

/** The sound to play for a clip now: its processed copy if ready, else the original (and the copy is requested). */
export function clipAudio(clip: Clip, asset: MediaAsset | undefined): PlayAudio | undefined {
  if (!asset?.audio) return undefined
  const key = variantKey(clip)
  if (!key) return asset.audio
  const v = useVariants.getState().map[key]
  if (v?.status === 'ready') return v.audio
  if (!v && waiting.get(clip.id)?.key !== key) {
    const old = waiting.get(clip.id)
    if (old) clearTimeout(old.timer)
    const pitch = clipPitch(clip)
    const denoise = clipDenoise(clip)
    const timer = window.setTimeout(() => {
      waiting.delete(clip.id)
      if (!useVariants.getState().map[key]) void request(key, asset, pitch, denoise).catch(() => undefined)
    }, 500)
    waiting.set(clip.id, { key, timer })
  }
  return asset.audio
}

/** The processed copy a clip needs, waiting for it (export). Rejects if it can't be made. */
export async function clipAudioReady(clip: Clip, asset: MediaAsset): Promise<PlayAudio | undefined> {
  if (!asset.audio) return undefined
  const key = variantKey(clip)
  if (!key) return asset.audio
  const v = useVariants.getState().map[key]
  return v?.audio ?? request(key, asset, clipPitch(clip), clipDenoise(clip))
}

/** Lets a failed copy be tried again. */
export const retryVariant = (key: string): void =>
  useVariants.setState((s) => {
    const { [key]: _gone, ...map } = s.map
    return { map }
  })

/**
 * Where a clip really contains sound, in timeline seconds, from its waveform.
 * Undefined while the waveform is still loading.
 */
export function clipSpeech(clip: Clip, asset: MediaAsset | undefined): Span[] | undefined {
  const w = asset?.waveform
  if (!w) return undefined
  const peaks = cachedPeaks(w.url)
  if (!peaks) {
    void loadPeaks(w.url).catch(() => undefined)
    return undefined
  }
  const a = sourceTimeAt(clip, 0)
  const b = sourceTimeAt(clip, clip.duration)
  const toTimeline = (s: number) => clip.start + localAt(clip, s)
  return soundSpans(peaks, w.peaksPerSecond, Math.min(a, b), Math.max(a, b), { threshold: -36, minSilence: 0.4, padding: 0.05 })
    .map((s) => {
      const [x, y] = [toTimeline(s.start), toTimeline(s.end)]
      return { start: Math.min(x, y), end: Math.max(x, y) }
    })
    .sort((x, y) => x.start - y.start)
}
