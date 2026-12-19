import { describe, expect, it } from 'vitest'
import type { Clip, Sequence } from '@shared/project'
import { audibleClips, clipGainAt, dbToGain, frameCenter, gainAutomation, planClipPieces, sourceTimeAt } from '@engine/playback'
import { adjustColor, colorParams, isNeutral, vignetteFactor } from '@engine/colorAdjust'

const clip = (o: Partial<Clip> = {}): Clip => ({
  id: 'c',
  trackId: 'A1',
  kind: 'audio',
  name: 'clip',
  mediaId: 'm',
  start: 10,
  duration: 4,
  sourceIn: 2,
  speed: 1,
  reversed: false,
  muted: false,
  hue: 0,
  effects: [],
  props: {},
  keyframes: {},
  ...o
})

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps)

describe('sourceTimeAt', () => {
  it('maps clip time to source time with speed', () => {
    const c = clip({ speed: 2 })
    expect(sourceTimeAt(c, 0)).toBe(2)
    expect(sourceTimeAt(c, 1)).toBe(4)
  })
  it('runs backwards for reversed clips', () => {
    const c = clip({ reversed: true, duration: 4, speed: 1 })
    expect(sourceTimeAt(c, 0)).toBe(6)
    expect(sourceTimeAt(c, 4)).toBe(2)
  })
  it('holds the source frame for freeze-frame stills', () => {
    expect(sourceTimeAt(clip({ kind: 'image', sourceIn: 3.3 }), 1.5)).toBe(3.3)
  })
})

describe('frameCenter', () => {
  it('targets the middle of the frame that contains t', () => {
    close(frameCenter(1 / 30, 30), 1.5 / 30)
    close(frameCenter(0.999 / 30, 30), 0.5 / 30)
    close(frameCenter(2, 25), 2.02)
  })
  it('leaves t alone when the rate is unknown', () => expect(frameCenter(1.234, undefined)).toBe(1.234))
})

describe('gain', () => {
  it('converts dB and treats −60 dB as silence', () => {
    close(dbToGain(0), 1)
    close(dbToGain(-6), 0.501187)
    expect(dbToGain(-60)).toBe(0)
  })
  it('applies volume and linear fades', () => {
    const c = clip({ props: { volume: -6, fadeIn: 1, fadeOut: 2 } })
    close(clipGainAt(c, 0), 0)
    close(clipGainAt(c, 0.5), 0.5 * dbToGain(-6))
    close(clipGainAt(c, 2), dbToGain(-6))
    close(clipGainAt(c, 3), 0.5 * dbToGain(-6))
  })
  it('builds automation from mid-fade onwards', () => {
    const c = clip({ props: { fadeIn: 1, fadeOut: 1 } })
    expect(gainAutomation(c, 10.5)).toEqual([
      { time: 10.5, value: 0.5, kind: 'set' },
      { time: 11, value: 1, kind: 'ramp' },
      { time: 13, value: 1, kind: 'ramp' },
      { time: 14, value: 0, kind: 'ramp' }
    ])
    expect(gainAutomation(c, 20)).toEqual([])
  })
  it('without fades only sets the level', () => {
    const pts = gainAutomation(clip({ props: { volume: 6 } }), 0)
    expect(pts[0]).toEqual({ time: 10, value: dbToGain(6), kind: 'set' })
    expect(pts.every((p) => Math.abs(p.value - dbToGain(6)) < 1e-9)).toBe(true)
  })
})

describe('audibleClips', () => {
  it('skips muted tracks, muted clips and non-audio clips', () => {
    const seq = {
      tracks: [
        { id: 'A1', kind: 'audio', muted: false },
        { id: 'A2', kind: 'audio', muted: true },
        { id: 'V1', kind: 'video', muted: false }
      ],
      clips: [clip({ id: 'a' }), clip({ id: 'b', muted: true }), clip({ id: 'c', trackId: 'A2' }), clip({ id: 'd', trackId: 'V1', kind: 'video' })]
    } as unknown as Sequence
    expect(audibleClips(seq).map((c) => c.id)).toEqual(['a'])
  })
})

describe('planClipPieces', () => {
  it('splits a forward clip into chunk pieces on the timeline', () => {
    // Source 2..6 s, chunks of 2 s → chunks 1 and 2, exactly aligned.
    const p = planClipPieces(clip(), 0, 100, 2, 60)
    expect(p).toMatchObject([
      { chunk: 1, reversed: false, when: 10, offset: 0, duration: 2 },
      { chunk: 2, reversed: false, when: 12, offset: 0, duration: 2 }
    ])
  })
  it('starts mid-chunk when playback starts inside the clip', () => {
    const p = planClipPieces(clip(), 10.5, 100, 2, 60)
    expect(p[0]).toMatchObject({ chunk: 1, reversed: false, when: 10.5, offset: 0.5, duration: 1.5 })
  })
  it('maps speed onto the timeline', () => {
    // 2× speed: 4 s on the timeline covers 8 s of source (2..10) → 4 chunks of 1 s on the timeline each.
    const p = planClipPieces(clip({ speed: 2 }), 0, 100, 2, 60)
    expect(p.map((x) => [x.chunk, x.when])).toEqual([
      [1, 10],
      [2, 11],
      [3, 12],
      [4, 13]
    ])
  })
  it('plays reversed clips from the end of the source range, reversed buffers', () => {
    const p = planClipPieces(clip({ reversed: true, sourceIn: 1 }), 0, 100, 2, 60)
    // Source 1..5 reversed: first heard is 5→4 (chunk 2, reversed offset 2-1=1), then chunk 1 (3..4 → 2..4), then chunk 0 (1..2).
    expect(p).toMatchObject([
      { chunk: 2, reversed: true, when: 10, offset: 1, duration: 1 },
      { chunk: 1, reversed: true, when: 11, offset: 0, duration: 2 },
      { chunk: 0, reversed: true, when: 13, offset: 0, duration: 1 }
    ])
  })
  it('stops at the end of the source audio and at `until`', () => {
    expect(planClipPieces(clip(), 0, 100, 2, 3).map((x) => x.duration)).toEqual([1])
    expect(planClipPieces(clip(), 0, 11, 2, 60)).toMatchObject([{ chunk: 1, reversed: false, when: 10, offset: 0, duration: 1 }])
  })
  it('covers the clip without gaps or overlaps', () => {
    const c = clip({ speed: 1.37, sourceIn: 0.31, duration: 7.3 })
    const p = planClipPieces(c, 10.2, 100, 0.5, 60)
    let t = 10.2
    for (const x of p) {
      close(x.when, t, 1e-9)
      t += x.duration / c.speed
    }
    close(t, c.start + c.duration, 1e-9)
  })
})

describe('colour', () => {
  it('neutral adjustments leave colours unchanged', () => {
    const p = colorParams(clip())
    expect(isNeutral(p)).toBe(true)
    for (const rgb of [
      [0, 0, 0],
      [1, 1, 1],
      [0.2, 0.5, 0.8]
    ] as [number, number, number][]) {
      const out = adjustColor(rgb, p)
      out.forEach((v, i) => close(v, rgb[i], 1e-9))
    }
  })
  it('exposure +50 doubles linear light', () => {
    const p = colorParams(clip({ props: { exposure: 50 } }))
    const [r] = adjustColor([0.5, 0.5, 0.5], p)
    // 0.5 sRGB = 0.214 linear → 0.428 linear = 0.686 sRGB
    close(r, 0.686, 0.002)
  })
  it('saturation −100 produces grey', () => {
    const [r, g, b] = adjustColor([0.9, 0.2, 0.1], colorParams(clip({ props: { saturation: -100 } })))
    close(r, g, 1e-9)
    close(g, b, 1e-9)
  })
  it('vignette darkens corners, not the centre', () => {
    expect(vignetteFactor(0, 0, 1)).toBe(1)
    expect(vignetteFactor(0.5, 0.5, 1)).toBeLessThan(0.05)
    expect(vignetteFactor(0.25, 0, 1)).toBe(1)
  })
})
