import { describe, expect, it } from 'vitest'
import type { Clip, Sequence } from '@shared/project'
import { createEmptySequence } from '@renderer/lib/clips'
import { sourceTimeAt } from '@engine/playback'
import { durationForEdge, entering, transitionAt, transitionSpan } from '@engine/effects/applied'

/** Transitions lie across the cut: half on the end of one clip, half on the start of the next. */

const clip = (c: Partial<Clip>): Clip => ({ id: 'x', kind: 'video', name: 'x', trackId: 'V', start: 0, duration: 4, sourceIn: 2, speed: 1, reversed: false, muted: false, hue: 0, effects: [], props: {}, keyframes: {}, ...c }) as Clip
const tr = (duration: number) => ({ presetId: 'cross-dissolve', name: 'Cross Dissolve', duration, easing: 'linear' as const })
const seq = (...clips: Clip[]): Sequence => ({ ...createEmptySequence(), fps: 30, clips })

const a = clip({ id: 'a' })
const b = clip({ id: 'b', start: 4, sourceIn: 10, transitionIn: tr(1) })

describe('a transition between two clips', () => {
  it('plays from half its length before the cut to half after it, half way at the cut', () => {
    const s = seq(a, b)
    expect(transitionSpan(b, a)).toEqual({ start: 3.5, end: 4.5, lead: 0.5 })
    expect(transitionAt(s, a, 3.49)).toBeUndefined()
    expect(transitionAt(s, a, 3.5)?.p).toBe(0)
    expect(transitionAt(s, a, 3.75)?.p).toBeCloseTo(0.25)
    expect(transitionAt(s, b, 4)?.p).toBeCloseTo(0.5)
    expect(transitionAt(s, b, 4.25)?.p).toBeCloseTo(0.75)
    expect(transitionAt(s, b, 4.5)).toBeUndefined()
  })

  it('keeps both clips running on the footage around the cut', () => {
    const s = seq(a, b)
    for (const t of [3.6, 3.99, 4, 4.4]) {
      const x = transitionAt(s, t < 4 ? a : b, t)!
      expect([x.from!.id, x.to.id, x.beforeCut]).toEqual(['a', 'b', t < 4])
      expect(sourceTimeAt(x.from!, t - x.from!.start)).toBeCloseTo(2 + t)
      expect(sourceTimeAt(x.to, t - x.to.start)).toBeCloseTo(10 + t - 4)
    }
  })

  it('does so for speed changes, reversed clips and keyframes too', () => {
    const fast = clip({ ...b, speed: 2, keyframes: { opacity: [{ id: 'k', t: 1, v: 50, easing: 'linear' }] } })
    const x = transitionAt(seq(a, fast), a, 3.6)!
    expect(sourceTimeAt(x.to, 3.6 - x.to.start)).toBeCloseTo(10 - 0.8)
    expect(x.to.start + x.to.keyframes.opacity[0].t).toBeCloseTo(5) // still on the same picture
    const back = clip({ ...b, reversed: true })
    const y = transitionAt(seq(a, back), a, 3.6)!
    expect(sourceTimeAt(y.to, 3.6 - y.to.start)).toBeCloseTo(14.4)
  })

  it('takes at most half of a short first clip, and the rest from the second', () => {
    const short = clip({ id: 'a', start: 3.6, duration: 0.4 })
    expect(transitionSpan(b, short)).toEqual({ start: 3.8, end: 4.8, lead: 0.2 })
    expect(transitionAt(seq(short, b), b, 4.7)?.from?.id).toBe('a')
  })

  it('starts with the clip when none is right before it, or when the clip has its own entrance', () => {
    const gap = clip({ id: 'a', duration: 3 })
    expect(transitionAt(seq(gap, b), gap, 2.9)).toBeUndefined()
    expect(transitionAt(seq(gap, b), b, 4)).toMatchObject({ p: 0, from: undefined })
    const moving = clip({ ...b, props: { motionIn: 'Zoom In' } })
    expect(transitionSpan(moving, a)).toEqual({ start: 4, end: 5, lead: 0 })
  })

  it('two in a row on one clip never overlap', () => {
    const mid = clip({ id: 'b', start: 4, duration: 1, transitionIn: tr(0.5) })
    const last = clip({ id: 'c', start: 5, transitionIn: tr(2) })
    expect(transitionSpan(mid, a).end).toBeLessThanOrEqual(transitionSpan(last, mid).start)
  })

  it('is prepared from where it begins', () => {
    expect(entering(seq(a, b), b)).toMatchObject({ id: 'b', start: 3.5, sourceIn: 9.5, duration: 4.5 })
    expect(entering(seq(a), a)).toBe(a)
  })

  it('gets the length that puts a dragged edge under the pointer', () => {
    for (const [edge, t] of [['right', 4.7], ['left', 3.3]] as const) {
      const d = durationForEdge(b, a, edge, t)
      expect(transitionSpan(b, a, d)[edge === 'right' ? 'end' : 'start']).toBeCloseTo(t)
    }
    const short = clip({ id: 'a', start: 3.6, duration: 0.4 })
    expect(transitionSpan(b, short, durationForEdge(b, short, 'right', 5.2)).end).toBeCloseTo(5.2)
    expect(durationForEdge(b, undefined, 'right', 5)).toBeCloseTo(1)
  })
})
