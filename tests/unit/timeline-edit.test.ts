import { describe, expect, it } from 'vitest'
import type { Clip, Track } from '@shared/project'
import { clipEnd, rippleDelete, splitClip } from '@engine/timeline'
import { withSpeed } from '@engine/speed'
import {
  carve,
  closeAllGaps,
  cropClip,
  deleteGapAt,
  findPasteOffset,
  fixLinks,
  insertTime,
  moveClips,
  nearestFreeDelta,
  rippleDeleteSync,
  shiftAfter,
  nearestTarget,
  rollEdit,
  slipClip,
  snapDelta,
  snapTargets,
  transitionTarget,
  trimClip,
  type EditContext
} from '@engine/edit'

const track = (id: string, kind: Track['kind'], locked = false): Track => ({ id, kind, name: id, locked, hidden: false, muted: false, height: 'normal' })
const TRACKS = [track('V2', 'video'), track('V1', 'video'), track('A1', 'audio'), track('A2', 'audio')]

let seq = 0
function clip(p: Partial<Clip> & Pick<Clip, 'trackId' | 'start' | 'duration'>): Clip {
  return {
    id: p.id ?? `c${++seq}`,
    kind: 'video',
    name: 'clip',
    sourceIn: 0,
    speed: 1,
    reversed: false,
    muted: false,
    hue: 0,
    effects: [],
    props: {},
    keyframes: {},
    mediaId: 'm',
    ...p
  }
}

function ctx(clips: Clip[], over: Partial<EditContext> = {}): EditContext {
  let n = 0
  return { tracks: TRACKS, clips, fps: 30, mediaDuration: () => 20, newId: () => `new${++n}`, ...over }
}

const byId = (clips: Clip[], id: string) => clips.find((c) => c.id === id)!
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('splitClip', () => {
  it('splits forward clips at the source offset', () => {
    const c = clip({ id: 'a', trackId: 'V1', start: 2, duration: 4, sourceIn: 1, speed: 2 })
    const [l, r] = splitClip(c, 3, 'b')!
    expect([l.start, l.duration, l.sourceIn]).toEqual([2, 1, 1])
    expect([r.start, r.duration, r.sourceIn]).toEqual([3, 3, 3])
  })
  it('gives the left half of a reversed clip the END of the source', () => {
    const c = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4, sourceIn: 1, reversed: true })
    const [l, r] = splitClip(c, 1, 'b')!
    // Source 1..5 played backwards: first second shows 5..4, the rest 4..1.
    expect([l.sourceIn, l.duration]).toEqual([4, 1])
    expect([r.sourceIn, r.duration]).toEqual([1, 3])
  })
  it('keeps a transition within half of what is left of its clip, on the left half only', () => {
    const c = clip({ trackId: 'V1', start: 0, duration: 4, transitionIn: { presetId: 'x', name: 'x', duration: 1.5 } })
    const [l, r] = splitClip(c, 1, 'b')!
    expect(l.transitionIn?.duration).toBe(0.5)
    expect(r.transitionIn).toBeUndefined()
    expect(withSpeed(c, { speed: 4 }).transitionIn?.duration).toBe(0.5)
  })
  it('refuses halves shorter than the minimum', () => {
    expect(splitClip(clip({ trackId: 'V1', start: 0, duration: 1 }), 0.01, 'x', 1 / 30)).toBeNull()
  })
})

describe('cropClip / carve', () => {
  it('crops reversed clips from the correct source end', () => {
    const c = clip({ trackId: 'V1', start: 0, duration: 4, sourceIn: 0, reversed: true })
    const tail = cropClip(c, 1, 4)!
    expect([tail.start, tail.duration, tail.sourceIn]).toEqual([1, 3, 0])
    const head = cropClip(c, 0, 3)!
    expect([head.duration, head.sourceIn]).toEqual([3, 1])
  })
  it('trims, splits and removes clips in an overwritten range', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 10 })
    const out = carve([a], 'V1', 3, 5, () => 'b')
    expect(out.map((c) => [c.id, c.start, clipEnd(c), c.sourceIn])).toEqual([
      ['a', 0, 3, 0],
      ['b', 5, 10, 5]
    ])
    expect(carve([a], 'V1', -1, 11, () => 'x')).toEqual([])
    expect(carve([a], 'V2', 3, 5, () => 'x')).toEqual([a])
  })
})

describe('shiftAfter', () => {
  const v = clip({ id: 'v', trackId: 'V1', start: 4, duration: 2, linkedId: 'a' })
  const a = clip({ id: 'a', trackId: 'A1', kind: 'audio', start: 4, duration: 2, linkedId: 'v' })
  const m = clip({ id: 'm', trackId: 'A1', kind: 'audio', start: 0, duration: 3 })
  const n = clip({ id: 'n', trackId: 'A1', kind: 'audio', start: 7, duration: 1 })
  const starts = (cs: Clip[]) => cs.map((c) => c.start)
  it('takes linked sound on other tracks along, and what follows it', () => {
    expect(starts(shiftAfter([v, a, m, n], ['V1'], 4, 2))).toEqual([6, 6, 0, 9])
  })
  it('moves left only as far as every track has room', () => {
    expect(starts(shiftAfter([v, a, m, n], ['V1'], 4, -3))).toEqual([3, 3, 0, 6])
  })
})

describe('transitionTarget', () => {
  const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4 })
  const b = clip({ id: 'b', trackId: 'V1', start: 4, duration: 4 })
  const c = clip({ id: 'c', trackId: 'V1', start: 9, duration: 4 })
  const all = [a, b, c]
  it('aims at the nearer cut, and stays on a clip that touches no other', () => {
    expect(transitionTarget(all, a, 0.1).id).toBe('b') // its only cut
    expect(transitionTarget(all, a, 3.9).id).toBe('b')
    expect(transitionTarget(all, b, 4.5).id).toBe('b')
    expect(transitionTarget(all, b, 7.9).id).toBe('b') // c does not touch it
    expect(transitionTarget(all, c, 12).id).toBe('c')
  })
})

describe('moveClips', () => {
  it('moves a linked pair together and keeps it in sync', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 4, linkedId: 'a' })
    const a = clip({ id: 'a', kind: 'audio', trackId: 'A1', start: 0, duration: 4, linkedId: 'v' })
    const r = moveClips(ctx([v, a]), new Set(['v', 'a']), 3)
    expect(byId(r.clips, 'v').start).toBe(3)
    expect(byId(r.clips, 'a').start).toBe(3)
    expect(byId(r.clips, 'v').linkedId).toBe('a')
  })
  it('never moves clips before 0', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 2, duration: 4 })
    const r = moveClips(ctx([v]), new Set(['v']), -5)
    expect(r.applied).toBe(-2)
    expect(byId(r.clips, 'v').start).toBe(0)
  })
  it('overwrites what it lands on', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 2 })
    const b = clip({ id: 'b', trackId: 'V1', start: 4, duration: 6 })
    const r = moveClips(ctx([v, b]), new Set(['v']), 5)
    expect(byId(r.clips, 'b')).toMatchObject({ start: 4, duration: 1 })
    expect(r.clips.find((c) => c.id !== 'v' && c.id !== 'b')).toMatchObject({ start: 7, duration: 3, sourceIn: 3 })
  })
  it('finds the nearest free place for a whole group and changes nothing else (free mode)', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 2, linkedId: 'a' })
    const a = clip({ id: 'a', trackId: 'A1', kind: 'audio', start: 0, duration: 2, linkedId: 'v' })
    const b = clip({ id: 'b', trackId: 'V1', start: 4, duration: 6 })
    const left = moveClips(ctx([v, a, b]), new Set(['v', 'a']), 3, 0, 'video', 'free')
    expect(left.clips.map((c) => [c.id, c.start, c.duration])).toEqual(expect.arrayContaining([['v', 2, 2], ['a', 2, 2], ['b', 4, 6]]))
    const right = moveClips(ctx([v, a, b]), new Set(['v', 'a']), 9, 0, 'video', 'free')
    expect(right.clips.map((c) => [c.id, c.start, c.duration])).toEqual(expect.arrayContaining([['v', 10, 2], ['a', 10, 2], ['b', 4, 6]]))
    expect(right.clips).toHaveLength(3)
  })
  it('never overlaps, and no nearer free place exists (compared with trying every place)', () => {
    let seed = 7
    const rnd = (n: number) => (seed = (seed * 16807) % 2147483647) % n
    for (let round = 0; round < 300; round++) {
      const place = (id: string, n: number) => {
        const out: Clip[] = []
        for (const trackId of ['V1', 'V2']) for (let i = 0, t = rnd(4); i < n; i++, t += rnd(5)) { const duration = 1 + rnd(4); out.push(clip({ id: `${id}${trackId}${i}`, trackId, start: t, duration })); t += duration }
        return out
      }
      const rest = place('r', 3)
      const moving = place('m', 2)
      const min = -Math.min(...moving.map((c) => c.start))
      const want = Math.max(min, rnd(30) - 5)
      const free = (d: number) => !moving.some((m) => rest.some((r) => r.trackId === m.trackId && r.start < clipEnd(m) + d - 1e-6 && clipEnd(r) > m.start + d + 1e-6))
      const got = nearestFreeDelta(rest, moving, want, min)
      expect(free(got) && got >= min).toBe(true)
      for (let d = min; d < 60; d++) if (free(d)) expect(Math.abs(d - want)).toBeGreaterThanOrEqual(Math.abs(got - want) - 1e-6)
    }
  })
  it('inserts by pushing later clips right in insert mode', () => {
    const v = clip({ id: 'v', trackId: 'V2', start: 0, duration: 2 })
    const b = clip({ id: 'b', trackId: 'V1', start: 0, duration: 6 })
    const r = moveClips(ctx([v, b]), new Set(['v']), 3, 1, 'video', 'insert')
    expect(byId(r.clips, 'v')).toMatchObject({ trackId: 'V1', start: 3 })
    expect(byId(r.clips, 'b')).toMatchObject({ start: 0, duration: 3 })
    expect(r.clips.find((c) => !['v', 'b'].includes(c.id))).toMatchObject({ start: 5, duration: 3, sourceIn: 3 })
  })
  it('changes tracks but not onto locked or missing tracks', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 2 })
    expect(byId(moveClips(ctx([v]), new Set(['v']), 0, -1).clips, 'v').trackId).toBe('V2')
    expect(moveClips(ctx([v]), new Set(['v']), 0, 1).trackOffset).toBe(0) // no V0 below V1
    const lockedTracks = [track('V2', 'video', true), track('V1', 'video')]
    expect(moveClips(ctx([v], { tracks: lockedTracks }), new Set(['v']), 0, -1).trackOffset).toBe(0)
  })
  it('leaves audio clips on their track when the drag changes video tracks', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 2, linkedId: 'a' })
    const a = clip({ id: 'a', kind: 'audio', trackId: 'A1', start: 0, duration: 2, linkedId: 'v' })
    const r = moveClips(ctx([v, a]), new Set(['v', 'a']), 1, -1, 'video')
    expect(byId(r.clips, 'v').trackId).toBe('V2')
    expect(byId(r.clips, 'a').trackId).toBe('A1')
  })
})

describe('trimClip', () => {
  it('trims the right edge, stopping at the next clip and at the source end', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4 })
    const b = clip({ id: 'b', trackId: 'V1', start: 6, duration: 2 })
    expect(trimClip(ctx([a, b]), 'a', 'right', 10).applied).toBe(2)
    expect(trimClip(ctx([a]), 'a', 'right', 100).applied).toBe(16) // media is 20 s
  })
  it('trims the left edge, limited by source start and the previous clip', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 5, duration: 4, sourceIn: 2 })
    const r = trimClip(ctx([a]), 'a', 'left', -10)
    expect(r.applied).toBe(-2)
    expect(byId(r.clips, 'a')).toMatchObject({ start: 3, duration: 6, sourceIn: 0 })
    const prev = clip({ id: 'p', trackId: 'V1', start: 0, duration: 4.5 })
    expect(trimClip(ctx([prev, a]), 'a', 'left', -10).applied).toBe(-0.5)
  })
  it('respects speed when converting to source time', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4, sourceIn: 0, speed: 2 }) // uses 8 s of 20
    expect(trimClip(ctx([a]), 'a', 'right', 100).applied).toBe(6) // 12 s of source left = 6 s timeline
  })
  it('uses the other end of the source for reversed clips', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4, sourceIn: 3, reversed: true })
    // Extending the right edge shows earlier source: only 3 s are available.
    const r = trimClip(ctx([a]), 'a', 'right', 10)
    expect(r.applied).toBe(3)
    expect(byId(r.clips, 'a')).toMatchObject({ duration: 7, sourceIn: 0 })
    // Extending the left edge shows later source: 20 - 7 = 13 s available (room on the timeline permitting).
    const later = { ...a, start: 30 }
    expect(trimClip(ctx([later]), 'a', 'left', -100).applied).toBe(-13)
    expect(trimClip(ctx([a]), 'a', 'left', -100).applied).toBe(0) // already at 0
  })
  it('never shortens below one frame', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 1 })
    close(byId(trimClip(ctx([a]), 'a', 'right', -5).clips, 'a').duration, 1 / 30)
  })
  it('ripple-trims: the clip keeps its start and later clips follow', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4, sourceIn: 0 })
    const b = clip({ id: 'b', trackId: 'V1', start: 4, duration: 2 })
    const other = clip({ id: 'o', trackId: 'V2', start: 4, duration: 2 })
    const r = trimClip(ctx([a, b, other]), 'a', 'left', 1, { ripple: true })
    expect(byId(r.clips, 'a')).toMatchObject({ start: 0, duration: 3, sourceIn: 1 })
    expect(byId(r.clips, 'b').start).toBe(3)
    expect(byId(r.clips, 'o').start).toBe(4) // other tracks untouched
    const ext = trimClip(ctx([a, b]), 'a', 'right', 2, { ripple: true })
    expect(byId(ext.clips, 'b').start).toBe(6)
  })
  it('ripple keeps later linked pairs in sync even when their audio is on another track', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4 })
    const v = clip({ id: 'v', trackId: 'V1', start: 4, duration: 2, linkedId: 'x' })
    const x = clip({ id: 'x', kind: 'audio', trackId: 'A2', start: 4, duration: 2, linkedId: 'v' })
    const r = trimClip(ctx([a, v, x]), 'a', 'right', -1, { ripple: true })
    expect([byId(r.clips, 'v').start, byId(r.clips, 'x').start]).toEqual([3, 3])
  })
  it('limits a ripple so shifted partners never overlap other clips', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4 })
    const v = clip({ id: 'v', trackId: 'V1', start: 4, duration: 2, linkedId: 'x' })
    const x = clip({ id: 'x', kind: 'audio', trackId: 'A2', start: 4, duration: 2, linkedId: 'v' })
    const music = clip({ id: 'm', kind: 'audio', trackId: 'A2', start: 0, duration: 3.5 })
    const r = trimClip(ctx([a, v, x, music]), 'a', 'right', -2, { ripple: true })
    expect(r.applied).toBe(-0.5)
    expect([byId(r.clips, 'v').start, byId(r.clips, 'x').start]).toEqual([3.5, 3.5])
  })
  it('trims a linked partner that shares the edge', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 4, linkedId: 'a' })
    const a = clip({ id: 'a', kind: 'audio', trackId: 'A1', start: 0, duration: 4, linkedId: 'v' })
    const r = trimClip(ctx([v, a]), 'v', 'right', -1, { linked: true })
    expect(byId(r.clips, 'a').duration).toBe(3)
  })
})

describe('rollEdit', () => {
  it('moves the cut without changing total length', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4, sourceIn: 0 })
    const b = clip({ id: 'b', trackId: 'V1', start: 4, duration: 4, sourceIn: 5 })
    const r = rollEdit(ctx([a, b]), 'a', 'b', 1)
    expect(byId(r.clips, 'a').duration).toBe(5)
    expect(byId(r.clips, 'b')).toMatchObject({ start: 5, duration: 3, sourceIn: 6 })
    const back = rollEdit(ctx([a, b]), 'a', 'b', -10)
    close(back.applied, -(4 - 1 / 30)) // a can shrink to one frame
    const longA = { ...a, duration: 8 }
    const longB = { ...b, start: 8 }
    expect(rollEdit(ctx([longA, longB]), 'a', 'b', -10).applied).toBe(-5) // b can only reveal 5 s of earlier source
  })
  it('refuses clips that are not adjacent', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 4 })
    const b = clip({ id: 'b', trackId: 'V1', start: 5, duration: 4 })
    expect(rollEdit(ctx([a, b]), 'a', 'b', 1).applied).toBe(0)
  })
  it('rolls the linked audio cut too', () => {
    const v1 = clip({ id: 'v1', trackId: 'V1', start: 0, duration: 4, linkedId: 'a1' })
    const v2 = clip({ id: 'v2', trackId: 'V1', start: 4, duration: 4, sourceIn: 4, linkedId: 'a2' })
    const a1 = clip({ id: 'a1', kind: 'audio', trackId: 'A1', start: 0, duration: 4, linkedId: 'v1' })
    const a2 = clip({ id: 'a2', kind: 'audio', trackId: 'A1', start: 4, duration: 4, sourceIn: 4, linkedId: 'v2' })
    const r = rollEdit(ctx([v1, v2, a1, a2]), 'v1', 'v2', 1, { linked: true })
    expect(byId(r.clips, 'a1').duration).toBe(5)
    expect(byId(r.clips, 'a2').start).toBe(5)
  })
})

describe('slipClip', () => {
  it('shifts the source within its limits and keeps position', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 3, duration: 4, sourceIn: 2 })
    const r = slipClip(ctx([a]), 'a', 100)
    expect(r.applied).toBe(14) // 20 - 4 - 2
    expect(byId(r.clips, 'a')).toMatchObject({ start: 3, duration: 4, sourceIn: 16 })
    expect(slipClip(ctx([a]), 'a', -100).applied).toBe(-2)
  })
  it('does nothing to stills and titles', () => {
    const t = clip({ id: 't', kind: 'title', trackId: 'V1', start: 0, duration: 4 })
    expect(slipClip(ctx([t]), 't', 1).applied).toBe(0)
  })
})

describe('insertTime (freeze frame)', () => {
  it('splits every track at t and keeps linked halves linked and in sync', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 6, linkedId: 'a' })
    const a = clip({ id: 'a', kind: 'audio', trackId: 'A1', start: 0, duration: 6, linkedId: 'v' })
    const later = clip({ id: 'l', trackId: 'V2', start: 4, duration: 1 })
    let n = 0
    const out = insertTime([v, a, later], new Set(['V1', 'V2', 'A1']), 2, 2, () => `r${++n}`)
    const rv = out.find((c) => c.trackId === 'V1' && c.id !== 'v')!
    const ra = out.find((c) => c.trackId === 'A1' && c.id !== 'a')!
    expect([rv.start, ra.start]).toEqual([4, 4])
    expect(rv.linkedId).toBe(ra.id)
    expect(ra.linkedId).toBe(rv.id)
    expect(byId(out, 'v').linkedId).toBe('a')
    expect(byId(out, 'l').start).toBe(6)
  })
})

describe('gaps', () => {
  const all = new Set(['V1', 'V2', 'A1'])
  it('deletes a gap on every track when all tracks are empty there', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 2 })
    const w = clip({ id: 'w', trackId: 'V1', start: 5, duration: 2, linkedId: 'x' })
    const x = clip({ id: 'x', kind: 'audio', trackId: 'A1', start: 5, duration: 2, linkedId: 'w' })
    const r = deleteGapAt([v, w, x], all, 'V1', 3)
    expect(r.applied).toBe(3)
    expect([byId(r.clips, 'w').start, byId(r.clips, 'x').start]).toEqual([2, 2])
  })
  it('closes only as much as other tracks allow, to keep sync', () => {
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 2 })
    const w = clip({ id: 'w', trackId: 'V1', start: 5, duration: 2 })
    const music = clip({ id: 'm', kind: 'audio', trackId: 'A1', start: 0, duration: 4 })
    const r = deleteGapAt([v, w, music], all, 'V1', 3)
    expect(r.applied).toBe(1)
    expect(byId(r.clips, 'w').start).toBe(4)
    const blocked = deleteGapAt([v, w, clip({ id: 'm', kind: 'audio', trackId: 'A1', start: 0, duration: 9 })], all, 'V1', 3)
    expect(blocked.applied).toBe(0)
  })
  it('closes all common gaps', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 1, duration: 2 })
    const b = clip({ id: 'b', trackId: 'A1', start: 6, duration: 2 })
    const r = closeAllGaps([a, b], all)
    expect(r.applied).toBe(4)
    expect([byId(r.clips, 'a').start, byId(r.clips, 'b').start]).toEqual([0, 2])
  })
})

describe('rippleDelete', () => {
  it('closes the hole on the same track only', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 2 })
    const b = clip({ id: 'b', trackId: 'V1', start: 2, duration: 3 })
    const o = clip({ id: 'o', trackId: 'V2', start: 4, duration: 1 })
    const out = rippleDelete([a, b, o], new Set(['a']))
    expect(byId(out, 'b').start).toBe(0)
    expect(byId(out, 'o').start).toBe(4)
  })
})

describe('rippleDeleteSync', () => {
  const unlocked = new Set(['V1', 'V2', 'A1', 'A2'])
  it('closes the hole and moves linked audio of later clips with them', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 2 })
    const v = clip({ id: 'v', trackId: 'V1', start: 2, duration: 3, linkedId: 'x' })
    const x = clip({ id: 'x', kind: 'audio', trackId: 'A2', start: 2, duration: 3, linkedId: 'v' })
    const out = rippleDeleteSync([a, v, x], new Set(['a']), unlocked)
    expect([byId(out, 'v').start, byId(out, 'x').start]).toEqual([0, 0])
  })
  it('only closes as far as the partner track allows', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 0, duration: 2 })
    const v = clip({ id: 'v', trackId: 'V1', start: 2, duration: 3, linkedId: 'x' })
    const x = clip({ id: 'x', kind: 'audio', trackId: 'A2', start: 2, duration: 3, linkedId: 'v' })
    const music = clip({ id: 'm', kind: 'audio', trackId: 'A2', start: 0, duration: 1.5 })
    const out = rippleDeleteSync([a, v, x, music], new Set(['a']), unlocked)
    expect([byId(out, 'v').start, byId(out, 'x').start]).toEqual([1.5, 1.5])
  })
  it('does not swallow gaps that existed before the deleted clip', () => {
    const a = clip({ id: 'a', trackId: 'V1', start: 3, duration: 2 })
    const b = clip({ id: 'b', trackId: 'V1', start: 5, duration: 1 })
    const out = rippleDeleteSync([a, b], new Set(['a']), unlocked)
    expect(byId(out, 'b').start).toBe(3)
  })
})

describe('insert move keeps sync', () => {
  it('pushes linked partners on other tracks along with the track it inserts into', () => {
    const ins = clip({ id: 'i', trackId: 'V2', start: 0, duration: 2 })
    const v = clip({ id: 'v', trackId: 'V1', start: 4, duration: 2, linkedId: 'x' })
    const x = clip({ id: 'x', kind: 'audio', trackId: 'A2', start: 4, duration: 2, linkedId: 'v' })
    const r = moveClips(ctx([ins, v, x]), new Set(['i']), 3, 1, 'video', 'insert')
    expect([byId(r.clips, 'v').start, byId(r.clips, 'x').start]).toEqual([6, 6])
  })
  it('splits the linked partner of a clip it cuts into', () => {
    const ins = clip({ id: 'i', trackId: 'V2', start: 0, duration: 1 })
    const v = clip({ id: 'v', trackId: 'V1', start: 0, duration: 4, linkedId: 'x' })
    const x = clip({ id: 'x', kind: 'audio', trackId: 'A1', start: 0, duration: 4, linkedId: 'v' })
    const r = moveClips(ctx([ins, v, x]), new Set(['i']), 2, 1, 'video', 'insert')
    const vr = r.clips.find((c) => c.trackId === 'V1' && c.start === 3)!
    const xr = r.clips.find((c) => c.trackId === 'A1' && c.start === 3)!
    expect(vr.linkedId).toBe(xr.id)
    expect(byId(r.clips, 'x').duration).toBe(2)
  })
})

describe('paste placement', () => {
  it('moves the whole group to the first offset where nothing overlaps', () => {
    const existing = [clip({ trackId: 'V1', start: 0, duration: 5 }), clip({ trackId: 'A1', start: 6, duration: 2 })]
    const pasted = [clip({ trackId: 'V1', start: 0, duration: 2 }), clip({ trackId: 'A1', start: 0, duration: 2 })]
    expect(findPasteOffset(existing, pasted, 0)).toBe(8)
    expect(findPasteOffset([], pasted, 3)).toBe(3)
  })
  it('drops links whose partner is missing', () => {
    const lone = clip({ id: 'x', trackId: 'V1', start: 0, duration: 1, linkedId: 'gone' })
    expect(fixLinks([lone])[0].linkedId).toBeUndefined()
  })
})

describe('snapping', () => {
  const targets = snapTargets([clip({ id: 'a', trackId: 'V1', start: 2, duration: 3 }), clip({ id: 'b', trackId: 'V1', start: 9, duration: 1 })], new Set(['b']), [7.5])
  it('collects sorted unique targets', () => {
    expect(targets).toEqual([0, 2, 5, 7.5])
  })
  it('finds the nearest target within the threshold', () => {
    expect(nearestTarget(targets, 4.9, 0.2)).toBe(5)
    expect(nearestTarget(targets, 6, 0.2)).toBeNull()
    expect(nearestTarget(targets, 100, 1)).toBeNull()
  })
  it('snaps whichever moving edge is closest', () => {
    // Clip spanning 10..12 moved by -4.6 → edges at 5.4 and 7.4; 7.4 is 0.1 from 7.5.
    const r = snapDelta(targets, [10, 12], -4.6, 0.25)
    close(r.delta, -4.5)
    expect(r.at).toBe(7.5)
    expect(snapDelta(targets, [10], -1, 0.1)).toEqual({ delta: -1, at: null })
  })
})
