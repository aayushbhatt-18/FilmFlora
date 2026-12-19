import { shiftKeyframes } from './keyframes'
import { fitTransition, windowOf } from './speed'
import type { Clip, Sequence } from '@shared/project'

/** Pure timeline operations. They never mutate their inputs. */

export const MIN_CLIP_DURATION = 1 / 30

export const clipEnd = (c: Clip): number => c.start + c.duration

export function sequenceDuration(seq: Pick<Sequence, 'clips'>): number {
  return seq.clips.reduce((max, c) => Math.max(max, clipEnd(c)), 0)
}

export function clipsOnTrack(clips: Clip[], trackId: string): Clip[] {
  return clips.filter((c) => c.trackId === trackId).sort((a, b) => a.start - b.start)
}

export function clipAtTime(clips: Clip[], trackId: string, time: number): Clip | undefined {
  return clips.find((c) => c.trackId === trackId && time >= c.start && time < clipEnd(c))
}

/**
 * Returns the earliest start ≥ `desired` at which a clip of `duration` fits on
 * `trackId` without overlapping existing clips.
 */
export function findFreeStart(clips: Clip[], trackId: string, desired: number, duration: number): number {
  const onTrack = clipsOnTrack(clips, trackId)
  let start = Math.max(0, desired)
  // Walk forward past each overlapping clip; the list is sorted so one pass suffices.
  for (const c of onTrack) {
    if (start < clipEnd(c) && start + duration > c.start) start = clipEnd(c)
  }
  return start
}

/** Shortest clip the editor allows: one frame. */
export const minDuration = (fps: number): number => 1 / Math.max(1, fps)

/** Source seconds a clip consumes (timeline duration × speed). */
export const sourceSpan = (c: Clip): number => c.duration * c.speed

/**
 * Splits a clip at `time`; returns null when either half would be shorter than
 * `minDur`. Reversed clips play their source backwards, so the left half takes
 * the END of the source range and the right half the start.
 */
export function splitClip(clip: Clip, time: number, rightId: string, minDur = MIN_CLIP_DURATION): [Clip, Clip] | null {
  const offset = time - clip.start
  if (offset < minDur - 1e-9 || clip.duration - offset < minDur - 1e-9) return null
  const left = fitTransition({ ...clip, ...windowOf(clip, 0, offset), effects: [...clip.effects] })
  const right: Clip = {
    ...clip,
    id: rightId,
    ...windowOf(clip, offset, clip.duration),
    start: time,
    effects: [...clip.effects],
    transitionIn: undefined,
    props: { ...clip.props }
  }
  // Keyframes stay on the same frames: the right half's clock starts `offset` later.
  return [left, shiftKeyframes(right, -offset)]
}

/** Removes clips and closes the gaps they leave on their own tracks. */
export function rippleDelete(clips: Clip[], ids: ReadonlySet<string>): Clip[] {
  const removed = clips.filter((c) => ids.has(c.id))
  return clips
    .filter((c) => !ids.has(c.id))
    .map((c) => {
      const shift = removed
        .filter((r) => r.trackId === c.trackId && clipEnd(r) <= c.start + 1e-9)
        .reduce((sum, r) => sum + r.duration, 0)
      return shift > 0 ? { ...c, start: Math.max(0, c.start - shift) } : c
    })
}
