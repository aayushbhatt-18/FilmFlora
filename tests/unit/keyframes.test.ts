import { describe, expect, it } from 'vitest'
import type { Clip, Easing, Keyframe, Sequence, Track } from '@shared/project'
import {
  adjacentKeyframe,
  automationTimes,
  cubicBezier,
  easeProgress,
  evaluateClip,
  keyframeIndexAt,
  keyframeTimes,
  propAt,
  shiftKeyframes,
  upsertKeyframe,
  valueAt
} from '@engine/keyframes'
import { splitClip } from '@engine/timeline'
import { cropClip, trimClip, type EditContext } from '@engine/edit'
import { clipGainAt, clipPanAt, dbToGain, gainAutomation, panAutomation } from '@engine/playback'
import { cropOf, getNum } from '@engine/properties'
import { clipGeometry, boxCorners, animatedClip } from '@renderer/components/preview/layers'
import { cropForAspect, gestureValues, startCrop, startMove, startRotate, startScale, toPictureUV } from '@renderer/components/preview/transformGestures'

let n = 0
const id = () => `k${++n}`
const kf = (t: number, v: number, easing: Easing = 'linear', bezier?: Keyframe['bezier']): Keyframe => ({ id: id(), t, v, easing, ...(bezier ? { bezier } : {}) })

function clip(p: Partial<Clip> = {}): Clip {
  return {
    id: p.id ?? `c${++n}`,
    trackId: 'V1',
    kind: 'video',
    name: 'clip',
    start: 0,
    duration: 10,
    sourceIn: 0,
    speed: 1,
    reversed: false,
    muted: false,
    hue: 0,
    effects: [],
    props: {},
    keyframes: {},
    ...p
  }
}

const TRACKS: Track[] = [{ id: 'V1', kind: 'video', name: 'V1', locked: false, hidden: false, muted: false, height: 'normal' }]
const SEQ = (clips: Clip[] = []): Sequence => ({ id: 's', name: 's', fps: 30, resolution: { width: 1920, height: 1080 }, aspect: '16:9', tracks: TRACKS, clips, markers: [] })

describe('cubicBezier', () => {
  it('is the identity for the linear curve and hits both ends', () => {
    for (const p of [0, 0.1, 0.37, 0.5, 0.9, 1]) expect(cubicBezier(0, 0, 1, 1, p)).toBeCloseTo(p, 6)
    expect(cubicBezier(0.42, 0, 0.58, 1, 0)).toBe(0)
    expect(cubicBezier(0.42, 0, 0.58, 1, 1)).toBe(1)
  })
  it('matches known CSS ease values', () => {
    // CSS "ease" (0.25, 0.1, 0.25, 1) at x = 0.5 is ≈ 0.8024.
    expect(cubicBezier(0.25, 0.1, 0.25, 1, 0.5)).toBeCloseTo(0.8024, 3)
    // ease-in-out is symmetric around the middle.
    expect(cubicBezier(0.42, 0, 0.58, 1, 0.5)).toBeCloseTo(0.5, 5)
    expect(cubicBezier(0.42, 0, 0.58, 1, 0.25) + cubicBezier(0.42, 0, 0.58, 1, 0.75)).toBeCloseTo(1, 5)
  })
  it('allows overshoot in y (anticipation / back easing)', () => {
    const ys = Array.from({ length: 101 }, (_, i) => cubicBezier(0.3, 1.6, 0.6, 1, i / 100))
    expect(Math.max(...ys)).toBeGreaterThan(1)
  })
  it('is monotonic in x even with extreme handles', () => {
    let prev = -Infinity
    for (let i = 0; i <= 200; i++) {
      const y = cubicBezier(0.9, 0, 0.1, 1, i / 200)
      expect(y).toBeGreaterThanOrEqual(prev - 1e-9)
      prev = y
    }
  })
})

describe('easeProgress / valueAt', () => {
  const pair = (easing: Easing, bezier?: Keyframe['bezier']) => [kf(1, 0, easing, bezier), kf(3, 100)]
  it('holds before the first and after the last keyframe', () => {
    const k = pair('linear')
    expect(valueAt(k, 0)).toBe(0)
    expect(valueAt(k, 5)).toBe(100)
    expect(valueAt([kf(2, 42)], 9)).toBe(42)
  })
  it('linear interpolates', () => {
    expect(valueAt(pair('linear'), 2)).toBeCloseTo(50, 9)
    expect(valueAt(pair('linear'), 1.5)).toBeCloseTo(25, 9)
  })
  it('ease in starts slow, ease out starts fast, ease in-out is symmetric', () => {
    expect(valueAt(pair('easeIn'), 1.5)).toBeLessThan(25)
    expect(valueAt(pair('easeOut'), 1.5)).toBeGreaterThan(25)
    expect(valueAt(pair('easeInOut'), 2)).toBeCloseTo(50, 4)
    expect(valueAt(pair('easeInOut'), 1.5)).toBeLessThan(25)
  })
  it('hold keeps the value until the next keyframe', () => {
    const k = pair('hold')
    expect(valueAt(k, 2.999)).toBe(0)
    expect(valueAt(k, 3)).toBe(100)
  })
  it('custom bezier uses its control points', () => {
    const k = pair('bezier', [0.25, 0.1, 0.25, 1])
    expect(valueAt(k, 2)).toBeCloseTo(80.24, 1)
    expect(easeProgress(kf(0, 0, 'bezier', [0, 0, 1, 1]), 0.3)).toBeCloseTo(0.3, 6)
  })
  it('the easing of a segment belongs to the keyframe that starts it', () => {
    const k = [kf(0, 0, 'hold'), kf(1, 10, 'linear'), kf(2, 30)]
    expect(valueAt(k, 0.5)).toBe(0)
    expect(valueAt(k, 1.5)).toBeCloseTo(20, 9)
  })
  it('finds the right segment among many keyframes', () => {
    const k = Array.from({ length: 50 }, (_, i) => kf(i, i * 2))
    expect(valueAt(k, 37.25)).toBeCloseTo(74.5, 9)
  })
})

describe('editing keyframe lists', () => {
  it('upsert updates a keyframe within tolerance, else inserts sorted and inherits the segment easing', () => {
    let k = [kf(0, 0, 'easeOut'), kf(4, 40)]
    k = upsertKeyframe(k, 4.01, 50, id, 0.02)
    expect(k.map((x) => [x.t, x.v])).toEqual([
      [0, 0],
      [4, 50]
    ])
    k = upsertKeyframe(k, 2, 99, id)
    expect(k.map((x) => x.t)).toEqual([0, 2, 4])
    expect(k[1].easing).toBe('easeOut')
    expect(keyframeIndexAt(k, 2.0001, 0.001)).toBe(1)
    expect(keyframeIndexAt(k, 3, 0.001)).toBe(-1)
  })
  it('lists keyframe times inside the clip and finds neighbours', () => {
    const c = clip({ duration: 5, keyframes: { scale: [kf(-1, 0), kf(1, 0), kf(3, 0)], opacity: [kf(1, 0), kf(4, 0), kf(9, 0)] } })
    expect(keyframeTimes(c)).toEqual([1, 3, 4])
    expect(keyframeTimes(c, 'opacity')).toEqual([1, 4])
    expect(adjacentKeyframe(c, 3, 1)).toBe(4)
    expect(adjacentKeyframe(c, 3, -1)).toBe(1)
    expect(adjacentKeyframe(c, 1, -1)).toBeNull()
    expect(adjacentKeyframe(c, 2, 1, 'opacity')).toBe(4)
  })
  it('evaluateClip bakes values in, and returns the same object when nothing is animated', () => {
    const plain = clip({ props: { scale: 80 } })
    expect(evaluateClip(plain, 3)).toBe(plain)
    const anim = clip({ props: { scale: 80 }, keyframes: { scale: [kf(0, 100), kf(10, 200)] } })
    const e = evaluateClip(anim, 5)
    expect(getNum(e, 'scale')).toBeCloseTo(150, 9)
    expect(evaluateClip(anim, 5)).toBe(e) // cached
    expect(getNum(anim, 'scale')).toBe(80) // the stored clip is untouched
    expect(propAt(anim, 'scale', 2.5)).toBeCloseTo(125, 9)
  })
})

describe('keyframes stay on their frames through edits', () => {
  // A scale ramp 100 → 200 between content seconds 2 and 6 of the clip.
  const animated = () => clip({ id: 'a', start: 10, duration: 8, sourceIn: 0, keyframes: { scale: [kf(2, 100), kf(6, 200)] } })
  const valueAtTimeline = (c: Clip, t: number) => propAt(c, 'scale', t - c.start)

  it('split: both halves show exactly what the original showed', () => {
    const c = animated()
    const [l, r] = splitClip(c, 14, 'b')!
    for (const t of [10, 12, 13.9, 14, 15, 16, 17.9]) {
      const half = t < 14 ? l : r
      expect(valueAtTimeline(half, t)).toBeCloseTo(valueAtTimeline(c, t), 9)
    }
    expect(r.keyframes.scale.map((k) => k.t)).toEqual([-2, 2])
  })
  it('trim of the head (normal and ripple) and crop keep values on the same frames', () => {
    const c = animated()
    const ctx: EditContext = { tracks: TRACKS, clips: [c], fps: 30, mediaDuration: () => 100, newId: () => 'x' }
    const trimmed = trimClip(ctx, 'a', 'left', 3).clips[0]
    expect(trimmed.start).toBe(13)
    for (const t of [13, 14, 16]) expect(valueAtTimeline(trimmed, t)).toBeCloseTo(valueAtTimeline(c, t), 9)

    // Ripple: the clip stays at 10 and its content after the cut moves 3 s earlier.
    const rippled = trimClip(ctx, 'a', 'left', 3, { ripple: true }).clips[0]
    expect(rippled.start).toBe(10)
    for (const t of [13, 14, 16]) expect(valueAtTimeline(rippled, t - 3)).toBeCloseTo(valueAtTimeline(c, t), 9)

    const cropped = cropClip(c, 12.5, 16)!
    for (const t of [12.5, 14, 15.9]) expect(valueAtTimeline(cropped, t)).toBeCloseTo(valueAtTimeline(c, t), 9)
  })
  it('shift helper', () => {
    const c = animated()
    expect(shiftKeyframes(c, 0)).toBe(c)
    expect(shiftKeyframes(c, -1).keyframes.scale.map((k) => k.t)).toEqual([1, 5])
  })
})

describe('keyframed audio automation', () => {
  const audio = (keyframes: Clip['keyframes'], props: Clip['props'] = {}) => clip({ kind: 'audio', start: 2, duration: 4, keyframes, props })
  it('gain follows keyframed volume (in dB) and still applies fades', () => {
    const c = audio({ volume: [kf(0, 0), kf(4, -12)] }, { fadeIn: 1 })
    expect(clipGainAt(c, 2)).toBeCloseTo(dbToGain(-6), 6)
    expect(clipGainAt(c, 0.5)).toBeCloseTo(dbToGain(-1.5) * 0.5, 6)
    const pts = gainAutomation(c, 0)
    expect(pts[0]).toMatchObject({ time: 2, kind: 'set' })
    // Dense enough to follow the curve, ending at the clip's end.
    expect(pts.length).toBeGreaterThan(40)
    expect(pts.at(-1)!.time).toBeCloseTo(6, 9)
    for (const p of pts) expect(p.value).toBeCloseTo(clipGainAt(c, p.time - c.start), 9)
    for (let i = 1; i < pts.length; i++) expect(pts[i].time).toBeGreaterThan(pts[i - 1].time)
  })
  it('starting mid-clip begins at the current value', () => {
    const c = audio({ volume: [kf(0, 0), kf(4, -12)] })
    const pts = gainAutomation(c, 4)
    expect(pts[0].time).toBe(4)
    expect(pts[0].value).toBeCloseTo(dbToGain(-6), 6)
  })
  it('pan automation follows keyframes; a static pan is a single set', () => {
    expect(panAutomation(audio({}, { pan: -50 }), 0)).toEqual([{ time: 2, value: -0.5, kind: 'set' }])
    const c = audio({ pan: [kf(0, -100), kf(2, 100, 'hold'), kf(4, 0)] })
    expect(clipPanAt(c, 1)).toBeCloseTo(0, 9)
    const pts = panAutomation(c, 0)
    expect(pts.some((p) => Math.abs(p.time - (2 + 4 - 1e-3)) < 1e-6)).toBe(true) // the hold's jump
  })
  it('automationTimes samples only where the value changes', () => {
    expect(automationTimes([kf(0, 5), kf(10, 5)], 0, 10)).toEqual([0, 10])
    const ts = automationTimes([kf(0, 0), kf(1, 1)], 0, 1, 0.25)
    expect(ts).toEqual([0, 0.25, 0.5, 0.75, 1])
  })
})

describe('crop geometry', () => {
  it('cropOf clamps so something is always left', () => {
    expect(cropOf(clip({ props: { cropL: 60, cropR: 60 } }))).toMatchObject({ l: 0.49, r: 0.49 })
  })
  it('shrinks the box around the kept part, which stays where it was', () => {
    const c = clip({ props: { cropL: 25, cropT: 10 } })
    const g = clipGeometry(c, SEQ())
    expect(g.w).toBeCloseTo(1920 * 0.75, 6)
    expect(g.h).toBeCloseTo(1080 * 0.9, 6)
    const [tl, , br] = boxCorners(g)
    // The kept part's corners are the same pixels of the uncropped frame.
    expect(tl[0]).toBeCloseTo(480, 6)
    expect(tl[1]).toBeCloseTo(108, 6)
    expect(br[0]).toBeCloseTo(1920, 6)
    expect(br[1]).toBeCloseTo(1080, 6)
    expect(g.src).toEqual({ x: 0.25, y: 0.1, w: 0.75, h: 0.9 })
    expect(clipGeometry(c, SEQ(), true).w).toBe(1920)
  })
  it('crop follows rotation, scale and flips', () => {
    const c = clip({ props: { cropL: 50, rotation: 90, scale: 50, flipH: true } })
    const g = clipGeometry(c, SEQ())
    // Flipped: the picture's left half is cropped, which is on the screen's right; rotated 90° that is down.
    expect(g.cx).toBeCloseTo(960, 6)
    expect(g.cy).toBeCloseTo(540 - 1920 * 0.25 * 0.5, 6)
  })
  it('cropForAspect keeps the largest centred region', () => {
    expect(cropForAspect(clip(), SEQ(), 1)).toEqual({ cropL: 21.9, cropR: 21.9, cropT: 0, cropB: 0 })
    expect(cropForAspect(clip(), SEQ(), 16 / 9)).toEqual({ cropL: 0, cropR: 0, cropT: 0, cropB: 0 })
    expect(cropForAspect(clip(), SEQ(), 9 / 16).cropL).toBeCloseTo(34.2, 1)
  })
})

describe('player handles', () => {
  const seq = SEQ()
  it('move offsets the keyframe-evaluated position, snaps to the centre, and locks an axis with Shift', () => {
    const c = clip({ keyframes: { posX: [kf(0, 100), kf(10, 300)] } })
    const g = startMove(c, 5, 500, 500) // posX at the playhead is 200
    expect(gestureValues(g, 550, 520).values).toEqual({ posX: 250, posY: 20 })
    expect(gestureValues(g, 550, 520, { shift: true }).values).toEqual({ posX: 250, posY: 0 })
    const snapped = gestureValues(g, 295, 505, { snap: true })
    expect(snapped.values).toEqual({ posX: 0, posY: 0 })
    expect(snapped.guides).toEqual({ v: true, h: true })
  })
  it('scale is proportional to the distance from the centre', () => {
    const g = startScale(clip(), seq, 0, 960 + 100, 540)
    expect(gestureValues(g, 960 + 150, 540).values.scale).toBe(150)
    expect(gestureValues(g, 960, 540 - 50).values.scale).toBe(50)
  })
  it('rotate follows the pointer angle; Shift snaps to 15°', () => {
    const g = startRotate(clip({ props: { rotation: 10 } }), seq, 0, 960 + 100, 540)
    expect(gestureValues(g, 960, 540 + 100).values.rotation).toBeCloseTo(100, 6)
    expect(gestureValues(g, 960 + 100, 540 + 40).values.rotation).toBeCloseTo(10 + (Math.atan2(40, 100) * 180) / Math.PI, 1)
    expect(gestureValues(g, 960 + 100, 540 + 40, { shift: true }).values.rotation).toBe(30)
  })
  it('crop handles map the pointer into the picture, even rotated', () => {
    const c = clip({ props: { rotation: 90 } })
    const g0 = clipGeometry(c, seq, true)
    // Rotated 90°: the picture's left edge is at the top of the screen.
    expect(toPictureUV(g0, 960, 540 - 960).u).toBeCloseTo(0, 6)
    const g = startCrop(c, seq, 0, 'l', 960, 540 - 960)
    expect(gestureValues(g, 960, 540 - 480).values.cropL).toBe(25)
    const mv = startCrop(clip({ props: { cropL: 10, cropR: 30 } }), seq, 0, 'move', 960, 540)
    // Moving the crop window keeps its size and stops at the picture's edge.
    expect(gestureValues(mv, 960 - 1000, 540).values).toMatchObject({ cropL: 0, cropR: 40 })
  })
})

describe('motion presets', () => {
  it('Zoom In scales and fades in, then leaves the clip untouched', () => {
    const c = clip({ props: { motionIn: 'Zoom In' } })
    const seq = SEQ([c])
    const start = animatedClip(c, seq, 0)
    expect(getNum(start, 'scale')).toBeCloseTo(50, 6)
    expect(getNum(start, 'opacity')).toBeCloseTo(0, 6)
    expect(animatedClip(c, seq, 5)).toBe(c)
  })
  it('Slide Up out leaves upwards, Ken Burns scales over the whole clip', () => {
    const c = clip({ props: { motionOut: 'Slide Up' } })
    expect(getNum(animatedClip(c, SEQ([c]), 10), 'posY')).toBeCloseTo(-540, 6)
    const kb = clip({ props: { motionIn: 'Ken Burns' } })
    expect(getNum(animatedClip(kb, SEQ([kb]), 5), 'scale')).toBeCloseTo(106, 6)
  })
  it('combines with keyframes', () => {
    const c = clip({ props: { motionIn: 'Fade' }, keyframes: { opacity: [kf(0, 50), kf(10, 50)] } })
    expect(getNum(animatedClip(c, SEQ([c]), 0.4), 'opacity')).toBeLessThan(50)
    expect(getNum(animatedClip(c, SEQ([c]), 3), 'opacity')).toBe(50)
  })
})
