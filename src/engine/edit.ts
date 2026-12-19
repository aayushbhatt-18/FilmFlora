import type { Clip, Track } from '@shared/project'
import { clipEnd, minDuration, sourceSpan, splitClip } from './timeline'
import { shiftKeyframes } from './keyframes'
import { localAt, windowOf } from './speed'

/**
 * Timeline editing operations: move, trim (normal and ripple), roll, slip,
 * insert time, close gaps, paste placement and snapping.
 *
 * Every function is pure: it takes the current clip list and returns a new
 * one, reusing unchanged Clip objects so React can skip re-rendering them.
 * Times are timeline seconds; `sourceIn` is seconds into the media file.
 *
 * Reversed clips play their source range backwards, so the clip's LEFT edge
 * shows the END of the source range. Trims and splits account for this.
 */

export interface EditContext {
  tracks: Track[]
  clips: Clip[]
  fps: number
  /** Length of the clip's media in seconds; undefined = unlimited (stills, titles, stickers). */
  mediaDuration: (clip: Clip) => number | undefined
  newId: () => string
}

export interface EditResult {
  clips: Clip[]
  /** The delta actually applied after constraints (same unit as the request). */
  applied: number
}

export type MoveMode = 'free' | 'overwrite' | 'insert'

const EPS = 1e-6

const sourceLimit = (ctx: EditContext, c: Clip): number => (c.kind === 'video' || c.kind === 'audio' ? (ctx.mediaDuration(c) ?? Infinity) : Infinity)
const lockedIds = (tracks: Track[]): Set<string> => new Set(tracks.filter((t) => t.locked).map((t) => t.id))

/** Expands ids with their linked partners. */
export function withPartners(clips: Clip[], ids: Iterable<string>): Set<string> {
  const out = new Set(ids)
  for (const c of clips) if (out.has(c.id) && c.linkedId) out.add(c.linkedId)
  return out
}

/** Drops links whose partner no longer exists or no longer points back. */
export function fixLinks(clips: Clip[]): Clip[] {
  const byId = new Map(clips.map((c) => [c.id, c]))
  let changed = false
  const out = clips.map((c) => {
    if (!c.linkedId) return c
    const p = byId.get(c.linkedId)
    if (p && p.linkedId === c.id) return c
    changed = true
    return { ...c, linkedId: undefined }
  })
  return changed ? out : clips
}

/**
 * The part of `c` between timeline times `from` and `to` (clamped to the clip),
 * with the source offset adjusted. Returns null if less than `minDur` remains.
 */
export function cropClip(c: Clip, from: number, to: number, minDur = 0): Clip | null {
  const start = Math.max(c.start, from)
  const end = Math.min(clipEnd(c), to)
  if (end - start < Math.max(minDur, EPS)) return null
  const leftCut = start - c.start
  const rightCut = clipEnd(c) - end
  if (leftCut < EPS && rightCut < EPS) return c
  return shiftKeyframes({
    ...c,
    ...windowOf(c, leftCut, c.duration - rightCut),
    start,
    // An incoming transition only survives if the clip's head is kept.
    transitionIn: leftCut < EPS && c.transitionIn ? { ...c.transitionIn, duration: Math.min(c.transitionIn.duration, (end - start) / 2) } : leftCut < EPS ? c.transitionIn : undefined
  }, -leftCut)
}

/**
 * Clears [from, to) on a track, as an overwrite edit does: clips inside are
 * removed, overlapping clips are trimmed, and a clip spanning the range is split.
 */
export function carve(clips: Clip[], trackId: string, from: number, to: number, newId: () => string, exclude: ReadonlySet<string> = new Set()): Clip[] {
  if (to - from < EPS) return clips
  const out: Clip[] = []
  for (const c of clips) {
    if (c.trackId !== trackId || exclude.has(c.id) || c.start >= to - EPS || clipEnd(c) <= from + EPS) {
      out.push(c)
      continue
    }
    const left = cropClip(c, c.start, from)
    const right = cropClip(c, to, clipEnd(c))
    if (left) out.push(left)
    // The right piece is a new clip; keep the original id on the left piece when there is one.
    if (right) out.push(left ? { ...right, id: newId(), linkedId: undefined } : right)
  }
  return out
}

// ------------------------------------------------------------------ move

/**
 * The delta nearest to `delta` (and not below `min`) at which none of `moving`
 * overlaps a clip of `rest` on the same track. The group keeps its shape.
 */
export function nearestFreeDelta(rest: Clip[], moving: Clip[], delta: number, min: number): number {
  // Each pair of clips on one track rules out the deltas between these two.
  const blocked: [number, number][] = []
  for (const m of moving) for (const r of rest) if (r.trackId === m.trackId) blocked.push([r.start - clipEnd(m), clipEnd(r) - m.start])
  blocked.sort((a, b) => a[0] - b[0])
  let lo = -Infinity
  let hi = Infinity
  let from = -Infinity
  let to = -Infinity
  // Join overlapping ranges; stop at the one holding `delta`.
  for (const [a, b] of [...blocked, [Infinity, Infinity] as [number, number]]) {
    if (a < to - EPS) {
      to = Math.max(to, b)
      continue
    }
    if (delta > from + EPS && delta < to - EPS) {
      lo = from
      hi = to
      break
    }
    from = a
    to = b
  }
  if (hi === Infinity) return Math.max(delta, min)
  return lo >= min - EPS && delta - lo <= hi - delta ? lo : hi
}

/** Index of `trackId` among tracks of the same kind (top to bottom). */
function kindIndex(tracks: Track[], trackId: string): { kind: Track['kind']; index: number; list: Track[] } | null {
  const t = tracks.find((x) => x.id === trackId)
  if (!t) return null
  const list = tracks.filter((x) => x.kind === t.kind)
  return { kind: t.kind, index: list.indexOf(t), list }
}

/**
 * Moves clips by `delta` seconds and `trackOffset` tracks (applied to clips on
 * tracks of `offsetKind`; positive = further down the list). Offsets that would
 * leave the track list or land on a locked track are reduced toward 0.
 *
 * - free: the group lands in the nearest place where it overlaps nothing.
 * - overwrite: moved clips replace whatever they land on (trim/split/remove).
 * - insert: clips at the drop point are split and pushed right to make room.
 */
export function moveClips(
  ctx: EditContext,
  ids: ReadonlySet<string>,
  delta: number,
  trackOffset = 0,
  offsetKind: Track['kind'] = 'video',
  mode: MoveMode = 'overwrite'
): EditResult & { trackOffset: number } {
  const moving = ctx.clips.filter((c) => ids.has(c.id))
  if (moving.length === 0) return { clips: ctx.clips, applied: 0, trackOffset: 0 }
  const locked = lockedIds(ctx.tracks)

  // Track offset: largest |offset| ≤ requested that keeps every clip on a valid, unlocked track.
  const targetTrack = (c: Clip, off: number): string | null => {
    const k = kindIndex(ctx.tracks, c.trackId)
    if (!k) return null
    if (k.kind !== offsetKind || off === 0) return c.trackId
    const t = k.list[k.index + off]
    return t && !locked.has(t.id) ? t.id : null
  }
  let off = trackOffset
  while (off !== 0 && moving.some((c) => targetTrack(c, off) === null)) off += off > 0 ? -1 : 1

  // Nothing may start before 0.
  const minStart = Math.min(...moving.map((c) => c.start))
  let d = Math.max(delta, -minStart)
  if (Math.abs(d) < EPS && off === 0) return { clips: ctx.clips, applied: 0, trackOffset: 0 }

  let rest = ctx.clips.filter((c) => !ids.has(c.id))
  if (mode === 'free') d = nearestFreeDelta(rest, moving.map((c) => ({ ...c, trackId: targetTrack(c, off)! })), d, -minStart)
  const moved = moving.map((c) => ({ ...c, start: c.start + d, trackId: targetTrack(c, off)! }))

  if (mode === 'overwrite') {
    for (const m of moved) rest = carve(rest, m.trackId, m.start, clipEnd(m), ctx.newId)
  } else if (mode === 'insert') {
    const byTrack = new Map<string, Clip[]>()
    for (const m of moved) byTrack.set(m.trackId, [...(byTrack.get(m.trackId) ?? []), m])
    for (const [trackId, group] of byTrack) {
      const at = Math.min(...group.map((m) => m.start))
      const push = Math.max(...group.map(clipEnd)) - at
      // Split the clip under the drop point, and its linked partner, so both halves stay paired.
      const under = rest.filter((c) => c.trackId === trackId && c.start < at - EPS && clipEnd(c) > at + EPS)
      const toSplit = withPartners(rest, under.map((c) => c.id))
      rest = splitStraddling(rest, new Set(rest.filter((c) => toSplit.has(c.id)).map((c) => c.trackId)), at, ctx.newId, minDuration(ctx.fps), toSplit)
      // Push the rest of the track right, plus (whole tails of) any track holding a linked partner.
      const tails = new Map<string, number>([[trackId, at]])
      let grew = true
      while (grew) {
        grew = false
        for (const c of rest) {
          const from = tails.get(c.trackId)
          if (from === undefined || c.start < from - EPS || !c.linkedId) continue
          const p = rest.find((x) => x.id === c.linkedId)
          if (p && (tails.get(p.trackId) ?? Infinity) > p.start + EPS) {
            tails.set(p.trackId, p.start)
            grew = true
          }
        }
      }
      rest = rest.map((c) => {
        const from = tails.get(c.trackId)
        return from !== undefined && c.start >= from - EPS ? { ...c, start: c.start + push } : c
      })
    }
  }
  return { clips: fixLinks([...rest, ...moved]), applied: d, trackOffset: off }
}

// ------------------------------------------------------------------ trim

/** Allowed delta range for moving a clip's left edge, ignoring neighbours (positive = shorten). */
export function leftEdgeRange(ctx: EditContext, c: Clip): [number, number] {
  const max = c.duration - minDuration(ctx.fps)
  // Extending the head consumes earlier source (later source when reversed).
  const min = c.kind === 'image' ? -Infinity : localAt(c, c.reversed ? sourceLimit(ctx, c) : 0)
  return [Math.min(0, min), Math.max(0, max)]
}

/** Allowed delta range for moving a clip's right edge, ignoring neighbours (positive = lengthen). */
export function rightEdgeRange(ctx: EditContext, c: Clip): [number, number] {
  const min = minDuration(ctx.fps) - c.duration
  const max = c.kind === 'image' ? Infinity : localAt(c, c.reversed ? 0 : sourceLimit(ctx, c)) - c.duration
  return [Math.min(0, min), Math.max(0, max)]
}

function applyLeftEdge(c: Clip, d: number, keepStart: boolean): Clip {
  const duration = c.duration - d
  // The clip's first frame moves d seconds into the content (either way): keyframes follow their frames.
  return shiftKeyframes({
    ...c,
    ...windowOf(c, d, c.duration),
    start: keepStart ? c.start : c.start + d,
    transitionIn: c.transitionIn ? { ...c.transitionIn, duration: Math.min(c.transitionIn.duration, duration / 2) } : undefined
  }, -d)
}

function applyRightEdge(c: Clip, d: number): Clip {
  const duration = c.duration + d
  return {
    ...c,
    ...windowOf(c, 0, duration),
    transitionIn: c.transitionIn ? { ...c.transitionIn, duration: Math.min(c.transitionIn.duration, duration / 2) } : undefined
  }
}

const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v))
const intersect = (a: [number, number], b: [number, number]): [number, number] => [Math.max(a[0], b[0]), Math.min(a[1], b[1])]

/**
 * Trims the left or right edge of a clip (and its linked partner, if `linked`).
 *
 * Normal trim stops at the neighbouring clip. Ripple trim keeps the clip's
 * position, changes its length and shifts everything after it on the same
 * tracks so no gap or overlap appears.
 */
export function trimClip(ctx: EditContext, id: string, edge: 'left' | 'right', delta: number, opts: { ripple?: boolean; linked?: boolean } = {}): EditResult {
  const clip = ctx.clips.find((c) => c.id === id)
  if (!clip) return { clips: ctx.clips, applied: 0 }
  const groupIds = opts.linked ? withPartners(ctx.clips, [id]) : new Set([id])
  const group = ctx.clips.filter((c) => groupIds.has(c.id))
  // Partners are only trimmed if they line up with the clip's edge.
  const members = group.filter((c) => c.id === id || (edge === 'left' ? Math.abs(c.start - clip.start) < EPS : Math.abs(clipEnd(c) - clipEnd(clip)) < EPS))
  const memberIds = new Set(members.map((c) => c.id))

  let range: [number, number] = [-Infinity, Infinity]
  for (const m of members) {
    range = intersect(range, edge === 'left' ? leftEdgeRange(ctx, m) : rightEdgeRange(ctx, m))
    if (!opts.ripple) {
      // Stop at neighbours on the same track.
      const others = ctx.clips.filter((c) => c.trackId === m.trackId && !memberIds.has(c.id))
      if (edge === 'left') {
        const prevEnd = Math.max(0, ...others.filter((c) => clipEnd(c) <= m.start + EPS).map(clipEnd))
        range = intersect(range, [prevEnd - m.start, Infinity])
      } else {
        const nextStart = Math.min(Infinity, ...others.filter((c) => c.start >= clipEnd(m) - EPS).map((c) => c.start))
        range = intersect(range, [-Infinity, nextStart - clipEnd(m)])
      }
    }
  }
  // Ripple: everything after the edited clip on the members' tracks shifts, and so
  // do the linked partners of those clips (wherever they are) to keep A/V sync.
  const sign = edge === 'left' ? -1 : 1
  const shifted = new Set<string>()
  if (opts.ripple) {
    const rippleTracks = new Map(members.map((m) => [m.trackId, clipEnd(m)]))
    for (const c of ctx.clips) {
      const end = rippleTracks.get(c.trackId)
      if (!memberIds.has(c.id) && end !== undefined && c.start >= end - EPS) shifted.add(c.id)
    }
    for (const c of ctx.clips) if (shifted.has(c.id) && c.linkedId && !memberIds.has(c.linkedId)) shifted.add(c.linkedId)
    // The shift may not push any of them into a clip that is not moving.
    let lo = -Infinity
    let hi = Infinity
    for (const c of ctx.clips) {
      if (!shifted.has(c.id)) continue
      for (const o of ctx.clips) {
        if (o.trackId !== c.trackId || shifted.has(o.id) || memberIds.has(o.id)) continue
        if (clipEnd(o) <= c.start + EPS) lo = Math.max(lo, clipEnd(o) - c.start)
        else if (o.start >= clipEnd(c) - EPS) hi = Math.min(hi, o.start - clipEnd(c))
      }
    }
    range = intersect(range, sign > 0 ? [lo, hi] : [-hi, -lo])
  }
  if (range[0] > range[1]) return { clips: ctx.clips, applied: 0 }
  const d = clamp(delta, range)
  if (Math.abs(d) < EPS) return { clips: ctx.clips, applied: 0 }

  const clips = ctx.clips.map((c) => {
    if (memberIds.has(c.id)) return edge === 'left' ? applyLeftEdge(c, d, !!opts.ripple) : applyRightEdge(c, d)
    if (shifted.has(c.id)) return { ...c, start: c.start + sign * d }
    return c
  })
  return { clips, applied: d }
}

// ------------------------------------------------------------------ roll

/** Clips closer than this look and play as if they touch. */
export const CUT_TOLERANCE = 1 / 60

/** The clip that ends where `c` starts on the same track, if any. */
export function leftNeighbor(clips: Clip[], c: Clip, tolerance = EPS): Clip | undefined {
  return clips.find((x) => x.id !== c.id && x.trackId === c.trackId && Math.abs(clipEnd(x) - c.start) < tolerance)
}

/** The clip that starts where `c` ends on the same track, if any. */
export function rightNeighbor(clips: Clip[], c: Clip, tolerance = EPS): Clip | undefined {
  return clips.find((x) => x.id !== c.id && x.trackId === c.trackId && Math.abs(x.start - clipEnd(c)) < tolerance)
}

/**
 * Roll edit: moves the cut between two adjacent clips by `delta`, lengthening
 * one and shortening the other so nothing else moves. Linked partners that
 * share the same cut roll with it.
 */
export function rollEdit(ctx: EditContext, leftId: string, rightId: string, delta: number, opts: { linked?: boolean } = {}): EditResult {
  const left = ctx.clips.find((c) => c.id === leftId)
  const right = ctx.clips.find((c) => c.id === rightId)
  if (!left || !right || left.trackId !== right.trackId || Math.abs(clipEnd(left) - right.start) > EPS) return { clips: ctx.clips, applied: 0 }

  const pairs: [Clip, Clip][] = [[left, right]]
  if (opts.linked && left.linkedId && right.linkedId) {
    const pl = ctx.clips.find((c) => c.id === left.linkedId)
    const pr = ctx.clips.find((c) => c.id === right.linkedId)
    if (pl && pr && pl.trackId === pr.trackId && Math.abs(clipEnd(pl) - pr.start) < EPS && Math.abs(pr.start - right.start) < EPS) pairs.push([pl, pr])
  }

  let range: [number, number] = [-Infinity, Infinity]
  for (const [l, r] of pairs) range = intersect(intersect(range, rightEdgeRange(ctx, l)), leftEdgeRange(ctx, r))
  if (range[0] > range[1]) return { clips: ctx.clips, applied: 0 }
  const d = clamp(delta, range)
  if (Math.abs(d) < EPS) return { clips: ctx.clips, applied: 0 }

  const lefts = new Set(pairs.map(([l]) => l.id))
  const rights = new Set(pairs.map(([, r]) => r.id))
  const clips = ctx.clips.map((c) => (lefts.has(c.id) ? applyRightEdge(c, d) : rights.has(c.id) ? applyLeftEdge(c, d, false) : c))
  return { clips, applied: d }
}

// ------------------------------------------------------------------ slip

/**
 * Slip edit: keeps the clip's position and length but changes which part of
 * the source it shows. `sourceDelta` is in source seconds (positive = later
 * material). Stills and titles cannot slip.
 */
export function slipClip(ctx: EditContext, id: string, sourceDelta: number, opts: { linked?: boolean } = {}): EditResult {
  const ids = opts.linked ? withPartners(ctx.clips, [id]) : new Set([id])
  const group = ctx.clips.filter((c) => ids.has(c.id) && (c.kind === 'video' || c.kind === 'audio'))
  if (group.length === 0) return { clips: ctx.clips, applied: 0 }
  let range: [number, number] = [-Infinity, Infinity]
  for (const c of group) range = intersect(range, [-c.sourceIn, sourceLimit(ctx, c) - sourceSpan(c) - c.sourceIn])
  if (range[0] > range[1]) return { clips: ctx.clips, applied: 0 }
  const d = clamp(sourceDelta, range)
  if (Math.abs(d) < EPS) return { clips: ctx.clips, applied: 0 }
  const groupIds = new Set(group.map((c) => c.id))
  return { clips: ctx.clips.map((c) => (groupIds.has(c.id) ? slipped(c, d) : c)), applied: d }
}

/** The clip showing footage `d` source seconds later; a ramp moves along, so the clip keeps its length and feel. */
const slipped = (c: Clip, d: number): Clip => ({ ...c, sourceIn: c.sourceIn + d, ...(c.ramp ? { ramp: c.ramp.map((p) => ({ ...p, s: p.s + d })) } : {}) })

// ------------------------------------------------------------------ insert time / gaps

/** Splits every clip on `trackIds` that straddles `t`, keeping linked pairs linked on both halves. */
export function splitStraddling(clips: Clip[], trackIds: ReadonlySet<string>, t: number, newId: () => string, minDur = 0, onlyIds?: ReadonlySet<string>): Clip[] {
  const straddlers = clips.filter((c) => trackIds.has(c.trackId) && (!onlyIds || onlyIds.has(c.id)) && c.start < t - EPS && clipEnd(c) > t + EPS)
  if (straddlers.length === 0) return clips
  const rightIds = new Map(straddlers.map((c) => [c.id, newId()]))
  const out: Clip[] = []
  for (const c of clips) {
    const rid = rightIds.get(c.id)
    const parts = rid ? splitClip(c, t, rid, Math.min(minDur, EPS)) : null
    if (!parts) {
      out.push(c)
      continue
    }
    const [l, r] = parts
    r.linkedId = c.linkedId && rightIds.has(c.linkedId) ? rightIds.get(c.linkedId) : undefined
    out.push(l, r)
  }
  return fixLinks(out)
}

/**
 * Inserts `amount` seconds of empty time at `t` on the given tracks: clips
 * crossing `t` are split and everything from `t` onwards moves right. Applying
 * it to every unlocked track keeps audio and video in sync.
 */
export function insertTime(clips: Clip[], trackIds: ReadonlySet<string>, t: number, amount: number, newId: () => string): Clip[] {
  const split = splitStraddling(clips, trackIds, t, newId)
  return split.map((c) => (trackIds.has(c.trackId) && c.start >= t - EPS ? { ...c, start: c.start + amount } : c))
}

/**
 * Shifts everything from `t` on the given tracks by `amount`, after a clip
 * before `t` changed its length. Linked partners on other tracks go along, with
 * whatever follows them there. Moving left stops where another track has no
 * more room, so nothing overlaps and no sound leaves its picture.
 */
export function shiftAfter(clips: Clip[], trackIds: Iterable<string>, t: number, amount: number): Clip[] {
  const tails = new Map<string, number>([...trackIds].map((id) => [id, t]))
  const byId = new Map(clips.map((c) => [c.id, c]))
  const moves = (c: Clip) => c.start >= (tails.get(c.trackId) ?? Infinity) - EPS
  let grew = true
  while (grew) {
    grew = false
    for (const c of clips) {
      const p = c.linkedId ? byId.get(c.linkedId) : undefined
      if (!p || !moves(c) || moves(p)) continue
      tails.set(p.trackId, p.start)
      grew = true
    }
  }
  let d = amount
  if (amount < 0) {
    const own = new Set(trackIds)
    for (const [trackId, from] of tails) {
      if (own.has(trackId)) continue
      const before = Math.max(0, ...clips.filter((c) => c.trackId === trackId && !moves(c)).map(clipEnd))
      d = Math.max(d, Math.min(0, before - from))
    }
  }
  return Math.abs(d) < EPS ? clips : clips.map((c) => (moves(c) ? { ...c, start: Math.max(0, c.start + d) } : c))
}

/** Empty ranges where no clip exists on any of the given tracks, before the last clip ends. */
export function findGaps(clips: Clip[], trackIds: ReadonlySet<string>): { start: number; end: number }[] {
  const spans = clips
    .filter((c) => trackIds.has(c.trackId))
    .map((c) => [c.start, clipEnd(c)] as const)
    .sort((a, b) => a[0] - b[0])
  const gaps: { start: number; end: number }[] = []
  let cursor = 0
  for (const [s, e] of spans) {
    if (s > cursor + EPS) gaps.push({ start: cursor, end: s })
    cursor = Math.max(cursor, e)
  }
  return gaps
}

/**
 * Removes the empty time around `t` on `trackId`. To keep every track in sync,
 * the gap is closed on all `trackIds` together, by as much as is empty on all
 * of them. Returns how many seconds were removed (0 if none).
 */
export function deleteGapAt(clips: Clip[], trackIds: ReadonlySet<string>, trackId: string, t: number, maxAmount = Infinity): EditResult {
  const onTrack = clips.filter((c) => c.trackId === trackId)
  if (onTrack.some((c) => t >= c.start - EPS && t <= clipEnd(c) + EPS)) return { clips, applied: 0 }
  const gapStart = Math.max(0, ...onTrack.filter((c) => clipEnd(c) <= t + EPS).map(clipEnd))
  const gapEnd = Math.min(Infinity, ...onTrack.filter((c) => c.start >= t - EPS).map((c) => c.start))
  if (!Number.isFinite(gapEnd)) return { clips, applied: 0 } // empty space after the last clip
  let amount = Math.min(maxAmount, gapEnd - gapStart)
  // Other tracks must also be empty in [gapEnd - amount, gapEnd].
  for (const c of clips) {
    if (!trackIds.has(c.trackId) || c.trackId === trackId) continue
    if (c.start < gapEnd - EPS && clipEnd(c) > gapEnd - amount + EPS) amount = Math.max(0, gapEnd - clipEnd(c))
    if (c.start < gapEnd - EPS && clipEnd(c) > gapEnd + EPS) amount = 0
  }
  if (amount < EPS) return { clips, applied: 0 }
  return { clips: clips.map((c) => (trackIds.has(c.trackId) && c.start >= gapEnd - EPS ? { ...c, start: c.start - amount } : c)), applied: amount }
}

/**
 * Ripple delete that keeps linked clips in sync: removes `ids`, then closes
 * each hole on the hole's track together with every track that holds a linked
 * partner of something that would move, by as much as is empty on all of them.
 */
export function rippleDeleteSync(clips: Clip[], ids: ReadonlySet<string>, unlocked: ReadonlySet<string>): Clip[] {
  const removed = clips.filter((c) => ids.has(c.id)).sort((a, b) => b.start - a.start)
  let out = fixLinks(clips.filter((c) => !ids.has(c.id)))
  for (const r of removed) {
    if (!unlocked.has(r.trackId)) continue
    // Tracks that must close the gap together: the hole's track plus partner tracks of anything after it.
    const tracks = new Set([r.trackId])
    let grew = true
    while (grew) {
      grew = false
      for (const c of out) {
        if (!tracks.has(c.trackId) || c.start < clipEnd(r) - EPS || !c.linkedId) continue
        const p = out.find((x) => x.id === c.linkedId)
        if (p && unlocked.has(p.trackId) && !tracks.has(p.trackId)) {
          tracks.add(p.trackId)
          grew = true
        }
      }
    }
    out = deleteGapAt(out, tracks, r.trackId, r.start + r.duration / 2, r.duration).clips
  }
  return out
}

/** Closes every gap that is empty on all of `trackIds`, shifting later material left. */
export function closeAllGaps(clips: Clip[], trackIds: ReadonlySet<string>): EditResult {
  const gaps = findGaps(clips, trackIds)
  if (gaps.length === 0) return { clips, applied: 0 }
  const removedBefore = (t: number) => gaps.filter((g) => g.end <= t + EPS).reduce((sum, g) => sum + (g.end - g.start), 0)
  const total = gaps.reduce((sum, g) => sum + (g.end - g.start), 0)
  return { clips: clips.map((c) => (trackIds.has(c.trackId) ? { ...c, start: c.start - removedBefore(c.start) } : c)), applied: total }
}

// ------------------------------------------------------------------ paste

/**
 * Smallest offset ≥ `desired` at which every pasted clip (positioned at
 * `c.start + offset`) fits without overlapping `existing`. The whole group moves
 * together, so linked pairs stay in sync.
 */
export function findPasteOffset(existing: Clip[], pasted: Clip[], desired: number): number {
  let offset = Math.max(desired, -Math.min(...pasted.map((c) => c.start)))
  for (let iter = 0; iter < 1000; iter++) {
    let bump = 0
    for (const p of pasted) {
      const s = p.start + offset
      const e = s + p.duration
      for (const c of existing) {
        if (c.trackId === p.trackId && c.start < e - EPS && clipEnd(c) > s + EPS) bump = Math.max(bump, clipEnd(c) - s)
      }
    }
    if (bump < EPS) return offset
    offset += bump
  }
  return offset
}

// ------------------------------------------------------------------ cuts

/**
 * The clip that receives a transition aimed at time `t` of `clip`: the one
 * after the nearer cut (a transition belongs to the clip it leads into). A clip
 * that touches no other gets it at its own start.
 */
export function transitionTarget(clips: Clip[], clip: Clip, t: number): Clip {
  const next = rightNeighbor(clips, clip, CUT_TOLERANCE)
  const atStart = !!leftNeighbor(clips, clip, CUT_TOLERANCE)
  if (next && (!atStart || clipEnd(clip) - t < t - clip.start)) return next
  return clip
}

// ------------------------------------------------------------------ snapping

/** Sorted, de-duplicated snap targets: 0, clip edges (except excluded clips), and extra times. */
export function snapTargets(clips: Clip[], exclude: ReadonlySet<string>, extra: number[] = []): number[] {
  const pts = [0, ...extra]
  for (const c of clips) {
    if (exclude.has(c.id)) continue
    pts.push(c.start, clipEnd(c))
  }
  pts.sort((a, b) => a - b)
  return pts.filter((p, i) => i === 0 || p - pts[i - 1] > EPS)
}

/** Nearest target to `t` within `threshold`, or null. Targets must be sorted. */
export function nearestTarget(targets: number[], t: number, threshold: number): number | null {
  let lo = 0
  let hi = targets.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (targets[mid] < t) lo = mid + 1
    else hi = mid
  }
  let best: number | null = null
  for (const i of [lo - 1, lo]) {
    const p = targets[i]
    if (p === undefined) continue
    if (Math.abs(p - t) <= threshold && (best === null || Math.abs(p - t) < Math.abs(best - t))) best = p
  }
  return best
}

/**
 * Adjusts a move/trim `delta` so one of the moving `edges` (their original
 * times) lands exactly on a target. Returns the adjusted delta and the snapped
 * time (for the on-screen snap line), or the original delta and null.
 */
export function snapDelta(targets: number[], edges: number[], delta: number, threshold: number): { delta: number; at: number | null } {
  let best: { delta: number; at: number; dist: number } | null = null
  for (const e of edges) {
    const t = e + delta
    const hit = nearestTarget(targets, t, threshold)
    if (hit !== null && (best === null || Math.abs(hit - t) < best.dist)) best = { delta: hit - e, at: hit, dist: Math.abs(hit - t) }
  }
  return best ? { delta: best.delta, at: best.at } : { delta, at: null }
}
