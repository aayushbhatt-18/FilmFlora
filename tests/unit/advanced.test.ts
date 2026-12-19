import { describe, expect, it } from 'vitest'
import type { Clip, SpeedPoint } from '@shared/project'
import { planClipPieces } from '@engine/playback'
import { splitClip } from '@engine/timeline'
import { localAt, RAMP_PRESETS, rampFrom, sourceAt, sourceLength, speedAt, windowOf, withSpeed } from '@engine/speed'
import { flattenPen, formatPen, maskOutline, MAX_MASK_POINTS, parsePen, polygonDistance } from '@engine/mask'
import { analyzeEnhance, formatEnhance, keyAlpha, keyParams, lensWarp, parseEnhance } from '@engine/picture'
import { CameraTracker, ObjectTracker, type Frame } from '@engine/motion/track'
import { Stabilizer } from '@engine/motion/stabilize'
import { simplifyPath } from '@engine/motion/path'
import { panelProps, SPLIT_LAYOUTS } from '@engine/layouts'
import { describeEdit } from '@engine/history'

const clip = (p: Partial<Clip> = {}): Clip => ({
  id: 'c', trackId: 't', kind: 'video', name: 'Shot', start: 5, duration: 8, sourceIn: 2, speed: 1, reversed: false, muted: false, hue: 0, effects: [], props: {}, keyframes: {}, ...p
})
const ramped = (p: Partial<Clip> = {}, preset = 'Hero Moment') => {
  const c = clip(p)
  return withSpeed(c, { ramp: rampFrom(c, RAMP_PRESETS[preset]) })
}

describe('speed ramps', () => {
  it('plays the same footage, in order, and the average speed matches the length', () => {
    for (const preset of Object.keys(RAMP_PRESETS))
      for (const reversed of [false, true]) {
        const c = ramped({ reversed }, preset)
        expect(sourceLength(c)).toBeCloseTo(8, 6)
        expect(sourceAt(c, 0)).toBeCloseTo(reversed ? 10 : 2, 4)
        expect(sourceAt(c, c.duration)).toBeCloseTo(reversed ? 2 : 10, 4)
        let last = sourceAt(c, 0)
        for (let i = 1; i <= 100; i++) {
          const s = sourceAt(c, (i / 100) * c.duration)
          expect(reversed ? last - s : s - last).toBeGreaterThan(0)
          last = s
        }
      }
  })
  it('localAt is the inverse of sourceAt', () => {
    const c = ramped()
    for (const t of [0, 0.7, 2, c.duration - 0.1]) expect(localAt(c, sourceAt(c, t))).toBeCloseTo(t, 6)
  })
  it('splitting and trimming never change which footage is slow', () => {
    const c = ramped()
    const [l, r] = splitClip(c, c.start + 2, 'r', 0.01)!
    for (const t of [0.5, 1.9, 2.1, 4]) {
      const part = t < 2 ? l : r
      const local = t < 2 ? t : t - 2
      expect(sourceAt(part, local)).toBeCloseTo(sourceAt(c, t), 4)
      expect(speedAt(part, local)).toBeCloseTo(speedAt(c, t), 3)
    }
    const w = { ...c, ...windowOf(c, 1, 3) }
    expect(sourceAt(w, 0.5)).toBeCloseTo(sourceAt(c, 1.5), 4)
  })
  it('keyframes stay on their frame', () => {
    const c = clip({ keyframes: { opacity: [{ id: 'k', t: 4, v: 1, easing: 'linear' }] } })
    const r = withSpeed(c, { ramp: rampFrom(c, RAMP_PRESETS.Montage) })
    expect(sourceAt(r, r.keyframes.opacity[0].t)).toBeCloseTo(6, 4)
    expect(withSpeed(r, { speed: 2 }).keyframes.opacity[0].t).toBeCloseTo(2, 4)
  })
  it('schedules sound without gaps and with the ramp’s speeds', () => {
    const c = ramped({ kind: 'audio' })
    const pieces = planClipPieces(c, 0, 100, 2, 60)
    expect(pieces[0].when).toBeCloseTo(5, 6)
    const last = pieces[pieces.length - 1]
    // Every piece reports the speed at its moments.
    for (const p of pieces) for (const [t, v] of p.speeds) expect(v).toBeCloseTo(speedAt(c, t - c.start + 1e-4), 1)
    expect(last.when).toBeLessThan(c.start + c.duration)
    for (let i = 1; i < pieces.length; i++) expect(pieces[i].when).toBeGreaterThan(pieces[i - 1].when)
  })
})

describe('masks', () => {
  it('outlines stay inside their box and within the shader limit', () => {
    for (const maskShape of ['rectangle', 'ellipse', 'star', 'heart']) {
      const o = maskOutline(clip({ props: { maskShape, maskW: 50, maskH: 40, maskRound: 30 } }), 1000, 500)!
      expect(o.length).toBeLessThanOrEqual(MAX_MASK_POINTS)
      expect(Math.max(...o.map((p) => Math.abs(p[0])))).toBeLessThanOrEqual(251)
      expect(Math.max(...o.map((p) => Math.abs(p[1])))).toBeLessThanOrEqual(104)
      expect(polygonDistance(o, 0, 0)).toBeLessThan(0)
      expect(polygonDistance(o, 400, 0)).toBeGreaterThan(0)
    }
    expect(maskOutline(clip(), 100, 100)).toBeNull()
  })
  it('pen paths survive saving, and curves stay within the limit', () => {
    const pts = Array.from({ length: 40 }, (_, i) => ({ x: i / 40, y: (i % 2) * 0.5, ix: -0.01, iy: 0, ox: 0.01, oy: 0 }))
    expect(parsePen(formatPen(pts))).toEqual(pts)
    expect(flattenPen(pts).length).toBeLessThanOrEqual(MAX_MASK_POINTS)
    expect(maskOutline(clip({ props: { maskShape: 'pen', maskPath: '' } }), 10, 10)).toBeNull()
  })
})

describe('picture tools', () => {
  it('keys out the screen colour (also in shade) and keeps skin and grey', () => {
    const k = keyParams(clip({ props: { chromaKey: true, keyColor: '#20B040' } }))!
    expect(keyAlpha(k, 0x20 / 255, 0xb0 / 255, 0x40 / 255)).toBe(0)
    expect(keyAlpha(k, 0.1, 0.62, 0.22)).toBeLessThan(0.1)
    expect(keyAlpha(k, 0.85, 0.65, 0.55)).toBe(1)
    expect(keyAlpha(k, 0.5, 0.5, 0.5)).toBe(1)
    expect(keyParams(clip())).toBeNull()
  })
  it('lens correction is off at level 0', () => {
    expect(lensWarp(clip({ props: { lensCorrection: true, lensLevel: 0 } }))).toBeNull()
    expect(lensWarp(clip({ props: { lensCorrection: true } }))![0]).toBeLessThan(0)
  })
  it('Auto Enhance stretches a flat dark picture and ignores one flat colour', () => {
    const px: number[] = []
    for (let i = 0; i < 4000; i++) {
      const v = 40 + (i % 60)
      px.push(v, v, v + 10, 255)
    }
    const e = analyzeEnhance(px)!
    expect(e.lo[0]).toBeGreaterThan(0.1)
    expect(e.hi[0]).toBeLessThan(0.7)
    expect(parseEnhance(formatEnhance(e))!.gamma).toBeCloseTo(e.gamma, 3)
    expect(analyzeEnhance(new Array(4000).fill(120))).toBeNull()
  })
})

/** A textured picture sampled through a moving window (so ground truth is known). */
function scene(w: number, h: number, ox: number, oy: number, rot = 0, scale = 1, obj?: { x: number; y: number }): Frame {
  const tex = (x: number, y: number) => 128 + 40 * Math.sin(x * 0.21 + Math.sin(y * 0.07) * 3) + 40 * Math.sin(y * 0.17 + Math.cos(x * 0.05) * 4) + 20 * Math.sin((x + y) * 0.43)
  const d = new Uint8Array(w * h)
  const cos = Math.cos(-rot) / scale
  const sin = Math.sin(-rot) / scale
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (obj && Math.abs(x - obj.x) < 16 && Math.abs(y - obj.y) < 16) {
        const u = Math.floor(x - obj.x + 16)
        const v = Math.floor(y - obj.y + 16)
        d[y * w + x] = ((u >> 2) * 7 + (v >> 2) * 13) % 5 > 2 ? 230 : 20
        continue
      }
      const a = x - w / 2 - ox
      const b = y - h / 2 - oy
      d[y * w + x] = tex(a * cos - b * sin + 500, a * sin + b * cos + 500)
    }
  return { w, h, d }
}

describe('motion', () => {
  it('measures camera shift, turn and zoom', () => {
    const cam = new CameraTracker()
    cam.next(scene(320, 180, 0, 0))
    const m = cam.next(scene(320, 180, 6.4, -3.2, 0.02, 1.015))
    expect(m.dx).toBeCloseTo(6.4, 0)
    expect(m.dy).toBeCloseTo(-3.2, 0)
    expect(m.rot).toBeCloseTo(0.02, 2)
    expect(m.scale).toBeCloseTo(1.015, 2)
  })
  it('follows an object across the picture while the background moves the other way', () => {
    const at = (i: number) => ({ x: 60 + i * 3.1, y: 90 + Math.sin(i / 8) * 25 })
    const t = new ObjectTracker(scene(320, 180, 0, 0, 0, 1, at(0)), { x: at(0).x - 16, y: at(0).y - 16, w: 32, h: 32 })
    for (let i = 1; i < 60; i++) {
      const s = t.next(scene(320, 180, -i, 0, 0, 1, at(i)))
      expect(Math.hypot(s.x - at(i).x, s.y - at(i).y)).toBeLessThan(2)
    }
  })
  it('stabilizing removes jitter and keeps a pan', () => {
    const n = 120
    const path = Array.from({ length: n }, (_, i) => i * 0.004 + (i % 2 ? 0.01 : -0.01))
    const data = new Float32Array(n * 4)
    for (let i = 1; i < n; i++) data[i * 4] = path[i] - path[i - 1]
    const s = new Stabilizer({ fps: 30, first: 0, data }, 0.5, 16 / 9)
    // What is left of the movement after the correction.
    const left = path.map((p, i) => p - s.at(i / 30).dx)
    const jitter = (v: number[]) => v.slice(2).reduce((m, x, i) => Math.max(m, Math.abs(x - 2 * v[i + 1] + v[i])), 0)
    expect(jitter(left)).toBeLessThan(jitter(path) * 0.05)
    expect(left[n - 10] - left[10]).toBeCloseTo(100 * 0.004, 1)
    expect(s.zoom).toBeGreaterThan(1)
    expect(s.zoom).toBeLessThan(1.1)
  })
  it('path simplification stays within tolerance', () => {
    const t = Array.from({ length: 200 }, (_, i) => i / 30)
    const v = t.map((x) => [Math.sin(x) * 100, x * 10])
    const keep = simplifyPath(t, v, [0.5, 0.5])
    expect(keep.length).toBeLessThan(60)
    for (let k = 1; k < keep.length; k++)
      for (let i = keep[k - 1]; i <= keep[k]; i++) {
        const p = (t[i] - t[keep[k - 1]]) / (t[keep[k]] - t[keep[k - 1]])
        expect(Math.abs(v[i][0] - (v[keep[k - 1]][0] * (1 - p) + v[keep[k]][0] * p))).toBeLessThanOrEqual(0.5001)
      }
  })
})

describe('split screen', () => {
  it('every layout covers the frame exactly and pictures fill their panels', () => {
    const frame = { width: 1920, height: 1080 }
    for (const l of SPLIT_LAYOUTS) {
      if (l.id !== '2-pip') expect(l.panels.reduce((s, p) => s + p.w * p.h, 0)).toBeCloseTo(1, 6)
      for (const p of l.panels) {
        const r = panelProps(p, frame, 608, 1080, 0)
        const shownW = 608 * (r.scale / 100) * (1 - r.cropL / 50)
        const shownH = 1080 * (r.scale / 100) * (1 - r.cropT / 50)
        expect(shownW).toBeCloseTo(p.w * 1920, 3)
        expect(shownH).toBeCloseTo(p.h * 1080, 3)
      }
    }
  })
})

describe('history labels', () => {
  const base = { tracks: [], markers: [], aspect: '16:9' as const, resolution: { width: 1920, height: 1080 }, clips: [clip()] }
  const ramp: SpeedPoint[] = [{ s: 2, v: 1 }, { s: 10, v: 2 }]
  it.each([
    ['Split "Shot"', [clip({ duration: 3 }), clip({ id: 'd', start: 8, duration: 5 })]],
    ['Delete "Shot"', []],
    ['Move – "Shot"', [clip({ start: 9 })]],
    ['Trim – "Shot"', [clip({ duration: 4 })]],
    ['Speed ramp – "Shot"', [withSpeed(clip(), { ramp })]],
    ['Speed 2× – "Shot"', [withSpeed(clip(), { speed: 2 })]],
    ['Opacity – "Shot"', [clip({ props: { opacity: 50 } })]],
    ['Add title "Hello"', [clip(), clip({ id: 't', kind: 'title', name: 'Hello' })]]
  ])('%s', (label, clips) => {
    expect(describeEdit(base, { ...base, clips })).toBe(label)
  })
})
