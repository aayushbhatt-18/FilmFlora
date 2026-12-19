import type { Clip, Sequence, Track } from '@shared/project'
import { getBool, getNum, getStr } from '../properties'
import { dbToGain, type GainPoint } from '../playback'
import { clipEnd } from '../timeline'

/**
 * The mixing rules shared by the preview's audio engine and the export:
 * track levels, solo, automatic ducking and how much a clip's pitch has to be
 * corrected. Pure, so it is unit-tested directly.
 */

/** Tracks that should be heard: not muted, and soloed if any track is. */
export function liveTracks(seq: Sequence): Track[] {
  const audio = seq.tracks.filter((t) => t.kind === 'audio')
  const solo = audio.some((t) => t.solo)
  return audio.filter((t) => !t.muted && (!solo || t.solo))
}

export const trackGain = (t: Track): number => dbToGain(t.volume ?? 0)
export const trackPan = (t: Track): number => Math.max(-1, Math.min(1, (t.pan ?? 0) / 100))

// ------------------------------------------------------------ ducking

export interface Span {
  start: number
  end: number
}

/** Merges overlapping spans and spans closer than `gap`. */
export function mergeSpans(spans: readonly Span[], gap = 0): Span[] {
  const out: Span[] = []
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1]
    if (last && s.start <= last.end + gap) last.end = Math.max(last.end, s.end)
    else out.push({ ...s })
  }
  return out
}

const ATTACK = 0.25
const RELEASE = 0.6
/** Pauses in speech shorter than this keep the music down. */
const HOLD = 0.8

/**
 * Gain curve of one track under ducking: wherever a clip with ducking turned
 * on speaks on another track, this track is lowered by that clip's amount.
 * `speech` returns the parts of a ducking clip that really contain sound (in
 * timeline seconds); undefined means "unknown", which counts as all of it.
 */
export function duckCurve(seq: Sequence, trackId: string, speech: (clip: Clip) => Span[] | undefined): { time: number; value: number }[] {
  const live = new Set(liveTracks(seq).map((t) => t.id))
  const triggers = seq.clips.filter((c) => c.kind === 'audio' && !c.muted && c.trackId !== trackId && live.has(c.trackId) && getBool(c, 'ducking'))
  // A track that itself holds a ducking clip is a voice track: it isn't lowered by others.
  if (triggers.length === 0 || seq.clips.some((c) => c.trackId === trackId && getBool(c, 'ducking'))) return []
  const spans: (Span & { level: number })[] = triggers.flatMap((c) => {
    const level = 1 - getNum(c, 'duckAmount') / 100
    return mergeSpans(speech(c) ?? [{ start: c.start, end: clipEnd(c) }], HOLD).map((s) => ({ ...s, level }))
  })
  // The lowest of all trapezoids at every corner; linear in between.
  const at = (t: number) =>
    spans.reduce((g, s) => {
      const down = t <= s.start - ATTACK || t >= s.end + RELEASE ? 0 : t < s.start ? (t - (s.start - ATTACK)) / ATTACK : t > s.end ? 1 - (t - s.end) / RELEASE : 1
      return Math.min(g, 1 - (1 - s.level) * down)
    }, 1)
  const corners = new Set<number>()
  for (const s of spans) for (const t of [s.start - ATTACK, s.start, s.end, s.end + RELEASE]) if (t > 0) corners.add(t)
  return [0, ...[...corners].sort((a, b) => a - b)].map((time) => ({ time, value: at(time) }))
}

/** A curve's value at `t` (linear between points, held outside). */
export function curveAt(curve: readonly { time: number; value: number }[], t: number): number {
  if (curve.length === 0) return 1
  if (t <= curve[0].time) return curve[0].value
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1]
    const b = curve[i]
    if (t <= b.time) return b.time === a.time ? b.value : a.value + ((b.value - a.value) * (t - a.time)) / (b.time - a.time)
  }
  return curve[curve.length - 1].value
}

/** A curve as automation from timeline time `from`. */
export const curveAutomation = (curve: readonly { time: number; value: number }[], from: number): GainPoint[] => [
  { time: from, value: curveAt(curve, from), kind: 'set' },
  ...curve.filter((p) => p.time > from + 1e-6).map((p): GainPoint => ({ ...p, kind: 'ramp' }))
]

// ------------------------------------------------------------ pitch

/** Pitch part of the voice presets, in semitones. */
const VOICE_PITCH: Record<string, number> = { Deep: -5, Bright: 3, Chipmunk: 8 }

/**
 * Semitones a clip's audio must be shifted by before it is played at the
 * clip's speed: the user's pitch, the voice preset, and the correction that
 * keeps the original pitch when the speed changed.
 */
export function clipPitch(clip: Clip): number {
  const wanted = getNum(clip, 'pitch') + (VOICE_PITCH[getStr(clip, 'voiceChanger')] ?? 0)
  // Beyond these speeds a stretched sound falls apart; it then follows the speed like tape.
  const keep = getBool(clip, 'keepPitch') && !clip.ramp?.length && clip.speed >= 0.25 && clip.speed <= 4
  const total = wanted - (keep ? 12 * Math.log2(clip.speed) : 0)
  return Math.abs(total) < 0.005 ? 0 : Math.round(total * 100) / 100
}

export const clipDenoise = (clip: Clip): number => (getBool(clip, 'denoise') ? Math.round(getNum(clip, 'denoiseLevel')) : 0)
