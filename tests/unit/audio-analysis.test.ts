import { describe, expect, it } from 'vitest'
import type { Clip, Sequence } from '@shared/project'
import { detectBeats, reduceForAnalysis, soundSpans, suggestThreshold } from '@engine/audio/analysis'
import { canRenderSound, encodeWav, renderSound } from '@engine/audio/synth'
import { alignToBeats, cutToSpans } from '@engine/audio/cuts'
import { LIBRARY_ITEMS } from '@renderer/lib/library'
import { clipPitch, curveAt, curveAutomation, duckCurve, liveTracks, mergeSpans } from '@engine/audio/mix'

const RATE = 12000
/** A drum-like pulse at every beat, over a pad and noise. */
function song(bpm: number, seconds: number, first: number, every = 1): { x: Float32Array; beats: number[] } {
  const x = new Float32Array(RATE * seconds)
  let seed = 7
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1
  for (let i = 0; i < x.length; i++) x[i] = 0.05 * Math.sin((2 * Math.PI * 220 * i) / RATE) + 0.01 * rnd()
  const beats: number[] = []
  for (let k = 0, t = first; t < seconds - 0.2; k++, t = first + (k * 60) / bpm) {
    beats.push(t)
    if (k % every) continue
    for (let i = 0; i < RATE * 0.15; i++) {
      const j = Math.round(t * RATE) + i
      if (j < x.length) x[j] += Math.exp(-i / (RATE * 0.03)) * (0.7 * Math.sin((2 * Math.PI * 70 * i) / RATE) + 0.25 * rnd())
    }
  }
  return { x, beats }
}

describe('beat detection', () => {
  it.each([[90, 0.3], [120, 0.5], [128, 0.11], [150, 0.2]])('finds the beats at %s BPM', (bpm, first) => {
    const { x, beats } = song(bpm, 20, first)
    const r = detectBeats(x, RATE)
    expect(r.bpm).toBeGreaterThan(bpm * 0.985)
    expect(r.bpm).toBeLessThan(bpm * 1.015)
    const hits = beats.filter((b) => r.beats.some((t) => Math.abs(t - b) < 0.035))
    expect(hits.length / beats.length).toBeGreaterThan(0.9)
    expect(r.beats.length).toBeLessThan(beats.length * 1.15)
  })
  it('keeps the beat through the drumless parts of library songs', () => {
    for (const [name, category] of [['Bright Horizons', 'Upbeat'], ['Clean Slate', 'Corporate'], ['Lo-Fi Window', 'Chill']]) {
      const s = renderSound(name, category, 60, RATE)
      const r = detectBeats(s.left, RATE)
      const gaps = r.beats.slice(1).map((t, i) => t - r.beats[i])
      const median = [...gaps].sort((a, b) => a - b)[gaps.length >> 1]
      expect(Math.abs(60 / median - r.bpm) / r.bpm).toBeLessThan(0.03)
      expect(gaps.filter((g) => Math.abs(g - median) > median * 0.2).length).toBeLessThan(gaps.length * 0.04)
      expect(Math.abs(r.beats.length - r.bpm)).toBeLessThan(r.bpm * 0.08)
    }
  })
  it('finds nothing in silence', () => expect(detectBeats(new Float32Array(RATE * 5), RATE).beats).toEqual([]))
  it('reduces PCM to mono', () => {
    const r = reduceForAnalysis(Int16Array.from([16384, -16384, 16384, 16384, 8192, 8192, 8192, 8192]), 2, 2)
    expect([...r]).toEqual([0.25, 0.25])
  })
})

describe('silence', () => {
  const peaks = new Uint8Array(1000) // 10 s at 100/s
  peaks.fill(2)
  peaks.fill(120, 100, 300)
  peaks.fill(120, 320, 400) // after a 0.2 s breath
  peaks.fill(120, 700, 800)
  peaks.fill(200, 900, 902) // click
  it('keeps speech with short pauses together and drops clicks', () => {
    const r = soundSpans(peaks, 100, 0, 10, { threshold: -30, minSilence: 0.5, padding: 0.1 })
    expect(r).toEqual([{ start: 0.9, end: 4.1 }, { start: 6.9, end: 8.1 }])
  })
  it('respects the range', () => {
    expect(soundSpans(peaks, 100, 2, 7.5, { threshold: -30, minSilence: 0.5, padding: 0.1 })).toEqual([{ start: 2, end: 4.1 }, { start: 6.9, end: 7.5 }])
  })
  it('suggests a threshold between noise and speech', () => {
    const t = suggestThreshold(peaks)
    expect(t).toBeGreaterThan(20 * Math.log10(2 / 255))
    expect(t).toBeLessThan(20 * Math.log10(120 / 255))
  })
})

describe('mixing', () => {
  const track = (id: string, extra = {}) => ({ id, kind: 'audio', name: id, locked: false, hidden: false, muted: false, height: 'normal', ...extra }) as Sequence['tracks'][number]
  const clip = (id: string, trackId: string, start: number, duration: number, props = {}, extra = {}) =>
    ({ id, trackId, kind: 'audio', name: id, start, duration, sourceIn: 0, speed: 1, reversed: false, muted: false, hue: 0, effects: [], props, keyframes: {}, ...extra }) as Clip
  const seq = (tracks: Sequence['tracks'], clips: Clip[]) => ({ tracks, clips }) as Sequence

  it('soloes tracks', () => {
    expect(liveTracks(seq([track('a'), track('b', { solo: true }), track('c', { solo: true, muted: true })], [])).map((t) => t.id)).toEqual(['b'])
  })
  it('ducks music under speech and lets it back up', () => {
    const s = seq([track('v'), track('m')], [clip('voice', 'v', 5, 10, { ducking: true, duckAmount: 60 }), clip('music', 'm', 0, 30)])
    const c = duckCurve(s, 'm', () => [{ start: 6, end: 8 }, { start: 8.5, end: 9 }, { start: 12, end: 13 }])
    expect(curveAt(c, 2)).toBe(1)
    expect(curveAt(c, 7)).toBeCloseTo(0.4)
    expect(curveAt(c, 8.2)).toBeCloseTo(0.4) // short pause: stays down
    expect(curveAt(c, 10.5)).toBe(1)
    expect(curveAt(c, 12.5)).toBeCloseTo(0.4)
    expect(duckCurve(s, 'v', () => undefined)).toEqual([])
    const auto = curveAutomation(c, 7)
    expect(auto[0]).toEqual({ time: 7, value: expect.closeTo(0.4), kind: 'set' })
    expect(auto.every((p, i) => i === 0 || p.time > auto[i - 1].time)).toBe(true)
  })
  it('merges spans', () => expect(mergeSpans([{ start: 3, end: 4 }, { start: 0, end: 1 }, { start: 1.2, end: 2 }], 0.5)).toEqual([{ start: 0, end: 2 }, { start: 3, end: 4 }]))
  it('corrects pitch for speed, unless turned off or extreme', () => {
    expect(clipPitch(clip('c', 'v', 0, 1, {}, { speed: 2 }))).toBe(-12)
    expect(clipPitch(clip('c', 'v', 0, 1, { keepPitch: false }, { speed: 2 }))).toBe(0)
    expect(clipPitch(clip('c', 'v', 0, 1, {}, { speed: 8 }))).toBe(0)
    expect(clipPitch(clip('c', 'v', 0, 1, { pitch: 3, voiceChanger: 'Deep' }))).toBe(-2)
  })
})

describe('library sounds', () => {
  it('every audio item has a sound that is audible, clean and repeatable', () => {
    for (const i of LIBRARY_ITEMS.filter((x) => x.kind === 'audio')) {
      expect(canRenderSound(i.name, i.category), i.name).toBe(true)
      const s = renderSound(i.name, i.category, Math.min(i.duration!, 20), 8000)
      let peak = 0
      let sum = 0
      for (const v of s.left) {
        peak = Math.max(peak, Math.abs(v))
        sum += v * v
      }
      expect(Number.isFinite(sum), i.name).toBe(true)
      expect(peak, i.name).toBeGreaterThan(0.05)
      expect(peak, i.name).toBeLessThanOrEqual(0.71)
      expect(Math.sqrt(sum / s.left.length), i.name).toBeGreaterThan(0.002)
    }
    expect(renderSound('Deep Hit', 'Impact', 3, 8000).left).toEqual(renderSound('Deep Hit', 'Impact', 3, 8000).left)
  })
  it('writes valid WAV files', () => {
    const w = new DataView(encodeWav({ left: Float32Array.from([0, 1]), right: Float32Array.from([-1, 0.5]) }, 48000))
    expect(w.byteLength).toBe(52)
    expect([w.getInt16(44, true), w.getInt16(46, true), w.getInt16(48, true), w.getInt16(50, true)]).toEqual([0, -32767, 32767, 16383])
  })
})

describe('cutting', () => {
  const c = (id: string, trackId: string, start: number, duration: number, extra = {}) =>
    ({ id, trackId, kind: 'video', name: id, start, duration, sourceIn: 0, speed: 1, reversed: false, muted: false, hue: 0, effects: [], props: {}, keyframes: {}, ...extra }) as Clip
  let n = 0
  const opts = { fps: 30, unlocked: new Set(['v', 'a']), newId: () => `n${n++}` }
  it('splits without removing, and leaves locked tracks alone', () => {
    const clips = [c('x', 'v', 0, 10)]
    expect(cutToSpans(clips, 'x', [{ start: 2, end: 4 }], { ...opts, remove: false }).clips.map((k) => [k.start, k.duration])).toEqual([[0, 2], [2, 2], [4, 6]])
    expect(cutToSpans(clips, 'x', [{ start: 2, end: 4 }], { ...opts, unlocked: new Set(), remove: true }).clips).toBe(clips)
  })
  it('puts cuts on reachable beats only', () => {
    const r = alignToBeats([c('a', 'v', 0, 1.4), c('b', 'v', 1.4, 1), c('c', 'v', 2.4, 1)], [0, 1, 2, 3, 4, 5], (k) => (k.id === 'a' ? 1.5 : 9), 0.2)
    expect(r.map((x) => [x.start, x.duration])).toEqual([[0, 1], [1, 1], [2, 1]])
  })
})
