import type { Clip, Sequence } from '@shared/project'
import { getNum } from './properties'
import { automationTimes, keyframesOf, propAt } from './keyframes'
import { clipEnd } from './timeline'
import { localAt, sourceAt, sourceLength, speedPieces } from './speed'

/**
 * Process-agnostic playback maths shared by the preview (Web Audio + WebGL)
 * and, later, the export renderer: timeline → source time mapping, audio
 * chunk planning and gain automation. No DOM or Web Audio types here, so it
 * is unit-tested directly.
 */

const EPS = 1e-9

/** Source time (seconds into the media) shown or heard `local` seconds into the clip. */
export function sourceTimeAt(clip: Clip, local: number): number {
  // A still made from video (freeze frame) always shows the same source frame.
  if (clip.kind === 'image') return clip.sourceIn
  return Math.min(clip.sourceIn + sourceLength(clip), Math.max(clip.sourceIn, sourceAt(clip, local)))
}

/**
 * The time to seek a decoder to so it shows source frame `floor(t·fps)`:
 * the middle of that frame, so container timestamp rounding (and small
 * start-time offsets) can't land on the neighbouring frame.
 */
export function frameCenter(t: number, fps: number | undefined): number {
  if (!fps || fps <= 0) return t
  return (Math.floor(t * fps + 1e-6) + 0.5) / fps
}

export const dbToGain = (db: number): number => (db <= -60 ? 0 : Math.pow(10, db / 20))

/** Audio clips that should be heard: on unmuted (and, when soloing, soloed) audio tracks and not muted themselves. */
export function audibleClips(seq: Sequence): Clip[] {
  const solo = seq.tracks.some((t) => t.kind === 'audio' && t.solo)
  const live = new Set(seq.tracks.filter((t) => t.kind === 'audio' && !t.muted && (!solo || t.solo)).map((t) => t.id))
  return seq.clips.filter((c) => c.kind === 'audio' && !c.muted && live.has(c.trackId) && c.mediaId)
}

/** Clip gain (linear) at `local` seconds into the clip: volume (keyframed or not) × fade in × fade out. */
export function clipGainAt(clip: Clip, local: number): number {
  const base = dbToGain(propAt(clip, 'volume', local))
  const fadeIn = Math.min(getNum(clip, 'fadeIn'), clip.duration)
  const fadeOut = Math.min(getNum(clip, 'fadeOut'), clip.duration)
  let g = base
  if (fadeIn > 0 && local < fadeIn) g *= Math.max(0, local / fadeIn)
  if (fadeOut > 0 && local > clip.duration - fadeOut) g *= Math.max(0, (clip.duration - local) / fadeOut)
  return g
}

/** One gain automation step in timeline seconds: jump to a value, or ramp linearly to it. */
export interface GainPoint {
  time: number
  value: number
  kind: 'set' | 'ramp'
}

/**
 * Gain automation for a clip from timeline time `from` onwards (fades are
 * linear ramps). The first point always "sets" the gain at `from`, so playback
 * that starts in the middle of a fade begins at the right level.
 */
export function gainAutomation(clip: Clip, from: number): GainPoint[] {
  const end = clipEnd(clip)
  const t0 = Math.max(from, clip.start)
  if (t0 >= end - EPS) return []
  const at = (t: number) => clipGainAt(clip, t - clip.start)
  const points: GainPoint[] = [{ time: t0, value: at(t0), kind: 'set' }]
  const fadeIn = Math.min(getNum(clip, 'fadeIn'), clip.duration)
  const fadeOut = Math.min(getNum(clip, 'fadeOut'), clip.duration)
  // Corners of the gain envelope after t0; between corners the gain is linear.
  const cornerSet = new Set([clip.start + fadeIn, end - fadeOut, end])
  // Keyframed volume: follow its curve with short linear ramps.
  const vol = keyframesOf(clip, 'volume')
  if (vol) for (const t of automationTimes(vol, t0 - clip.start, clip.duration)) cornerSet.add(clip.start + t)
  const corners = [...cornerSet].filter((t) => t > t0 + EPS && t <= end + EPS).sort((a, b) => a - b)
  let last = t0
  for (const t of corners) {
    if (t - last <= EPS) continue
    points.push({ time: t, value: at(t), kind: 'ramp' })
    last = t
  }
  return points
}

/** Stereo balance (−1..1) at `local` seconds into the clip. */
export const clipPanAt = (clip: Clip, local: number): number => Math.max(-1, Math.min(1, propAt(clip, 'pan', local) / 100))

/** Pan automation from timeline time `from` (just the starting value when pan isn't keyframed). */
export function panAutomation(clip: Clip, from: number): GainPoint[] {
  const end = clipEnd(clip)
  const t0 = Math.max(from, clip.start)
  if (t0 >= end - EPS) return []
  const points: GainPoint[] = [{ time: t0, value: clipPanAt(clip, t0 - clip.start), kind: 'set' }]
  const kfs = keyframesOf(clip, 'pan')
  if (kfs)
    for (const t of automationTimes(kfs, t0 - clip.start, clip.duration))
      if (clip.start + t > t0 + EPS) points.push({ time: clip.start + t, value: clipPanAt(clip, t), kind: 'ramp' })
  return points
}

/** A piece of one source chunk to play, as Web Audio needs it. */
export interface AudioPiece {
  /** Source chunk index (chunk k covers source seconds [k·C, (k+1)·C)). */
  chunk: number
  /** Play the chunk backwards (reversed clip). */
  reversed: boolean
  /** Timeline time at which this piece starts sounding. */
  when: number
  /** Seconds into the (possibly reversed) chunk buffer where playback starts. */
  offset: number
  /** Source seconds to play. */
  duration: number
  /** Speeds to play it at, in playing order: [timeline time, speed]. One entry unless the clip has a speed ramp. */
  speeds: [number, number][]
}

/**
 * Splits the part of `clip` that plays at or after timeline time `from` into
 * per-chunk pieces, earliest first, stopping at timeline time `until`.
 * `mediaLength` is the media's audio length in seconds: material past it is silent.
 */
export function planClipPieces(clip: Clip, from: number, until: number, chunkSeconds: number, mediaLength: number): AudioPiece[] {
  const t0 = Math.max(from, clip.start)
  const t1 = Math.min(until, clipEnd(clip))
  if (t1 - t0 <= EPS || clip.speed <= 0) return []
  const C = chunkSeconds
  const sA = sourceTimeAt(clip, t0 - clip.start)
  const sB = sourceTimeAt(clip, t1 - clip.start)
  const lo = Math.max(0, Math.min(sA, sB))
  const hi = Math.min(mediaLength, Math.max(sA, sB))
  if (hi - lo <= EPS) return []
  // Timeline time at which source time s is heard.
  const timelineOf = (s: number) => clip.start + localAt(clip, s)
  const speeds = (a: number, b: number): [number, number][] => {
    const parts = speedPieces(clip, a, b)
    return clip.reversed ? parts.reverse().map(([, y, v]) => [timelineOf(y), v]) : parts.map(([x, , v]) => [timelineOf(x), v])
  }

  const pieces: AudioPiece[] = []
  const first = Math.floor(lo / C + EPS)
  const last = Math.ceil(hi / C - EPS) - 1
  for (let k = first; k <= last; k++) {
    const a = Math.max(lo, k * C)
    const b = Math.min(hi, (k + 1) * C)
    if (b - a <= EPS) continue
    const chunkLen = Math.min(C, mediaLength - k * C)
    if (clip.reversed) {
      // The reversed buffer's position p holds source time k·C + chunkLen − p; play from b down to a.
      pieces.push({ chunk: k, reversed: true, when: timelineOf(b), offset: k * C + chunkLen - b, duration: b - a, speeds: speeds(a, b) })
    } else {
      pieces.push({ chunk: k, reversed: false, when: timelineOf(a), offset: a - k * C, duration: b - a, speeds: speeds(a, b) })
    }
  }
  return pieces.sort((x, y) => x.when - y.when)
}
