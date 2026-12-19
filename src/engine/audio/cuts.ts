import type { Clip } from '@shared/project'
import { rippleDeleteSync } from '../edit'
import { snapToFrame } from '../timecode'
import { clipEnd, minDuration, splitClip } from '../timeline'
import type { Span } from './mix'

/**
 * Cuts a clip (with its linked partner) at the edges of `keep` (timeline
 * seconds). With `remove`, everything outside is deleted and the gaps close,
 * keeping linked tracks in sync; otherwise the clip is only split.
 */
export function cutToSpans(
  clips: Clip[],
  clipId: string,
  keep: readonly Span[],
  opts: { fps: number; unlocked: ReadonlySet<string>; newId: () => string; remove: boolean }
): { clips: Clip[]; removed: number; pieces: string[] } {
  const target = clips.find((c) => c.id === clipId)
  if (!target || !opts.unlocked.has(target.trackId)) return { clips, removed: 0, pieces: [] }
  const partner = clips.find((c) => c.id === target.linkedId && c.linkedId === target.id && opts.unlocked.has(c.trackId))
  const snap = (t: number) => snapToFrame(t, opts.fps)
  const spans = keep.map((s) => ({ start: snap(s.start), end: snap(s.end) })).filter((s) => s.end - s.start >= minDuration(opts.fps) / 2)
  const cuts = [...new Set(spans.flatMap((s) => [s.start, s.end]))].sort((a, b) => a - b)

  const made = new Map<string, Clip[]>()
  for (const c of partner ? [target, partner] : [target]) {
    const parts: Clip[] = []
    let rest = c
    for (const t of cuts) {
      const r = splitClip(rest, t, opts.newId(), minDuration(opts.fps))
      if (!r) continue
      parts.push({ ...r[0], linkedId: undefined })
      rest = r[1]
    }
    parts.push({ ...rest, linkedId: undefined })
    made.set(c.id, parts)
  }
  // Link the pieces that sit at the same time again.
  if (partner) {
    for (const a of made.get(target.id)!) {
      const b = made.get(partner.id)!.find((x) => Math.abs(x.start - a.start) < 1e-4 && Math.abs(x.duration - a.duration) < 1e-4)
      if (b) {
        a.linkedId = b.id
        b.linkedId = a.id
      }
    }
  }
  const all = clips.flatMap((c) => made.get(c.id) ?? [c])
  const pieces = made.get(target.id)!
  if (!opts.remove) return { clips: all, removed: 0, pieces: pieces.map((c) => c.id) }
  const silent = (c: Clip) => !spans.some((s) => c.start + c.duration / 2 >= s.start && c.start + c.duration / 2 < s.end)
  const drop = new Set([...made.values()].flat().filter(silent).map((c) => c.id))
  return {
    clips: rippleDeleteSync(all, drop, opts.unlocked),
    removed: pieces.filter((c) => drop.has(c.id)).reduce((s, c) => s + c.duration, 0),
    pieces: pieces.filter((c) => !drop.has(c.id)).map((c) => c.id)
  }
}

/**
 * Re-times a run of touching clips so each cut lands on a beat: every clip
 * gets the beat nearest to its current end that its footage can reach.
 * `room(clip)` is the longest the clip can be. Returns new starts/durations.
 */
export function alignToBeats(run: readonly Clip[], beats: readonly number[], room: (c: Clip) => number, minLength: number): { id: string; start: number; duration: number }[] {
  const out: { id: string; start: number; duration: number }[] = []
  let t = run[0]?.start ?? 0
  for (const c of run) {
    const wanted = t + c.duration
    const longest = t + room(c)
    const possible = beats.filter((b) => b >= t + minLength - 1e-6 && b <= longest + 1e-6)
    const beat = possible.reduce((best, b) => (Math.abs(b - wanted) < Math.abs(best - wanted) ? b : best), possible[0] ?? NaN)
    const end = Number.isFinite(beat) ? beat : Math.min(wanted, longest)
    out.push({ id: c.id, start: t, duration: end - t })
    t = end
  }
  return out
}

/** Clips on the track of `clipId` that touch each other without gaps, around it. */
export function touchingRun(clips: readonly Clip[], clipId: string): Clip[] {
  const c = clips.find((x) => x.id === clipId)
  if (!c) return []
  const lane = clips.filter((x) => x.trackId === c.trackId).sort((a, b) => a.start - b.start)
  let i = lane.indexOf(c)
  let j = i
  while (i > 0 && Math.abs(clipEnd(lane[i - 1]) - lane[i].start) < 0.02) i--
  while (j < lane.length - 1 && Math.abs(clipEnd(lane[j]) - lane[j + 1].start) < 0.02) j++
  return lane.slice(i, j + 1)
}
