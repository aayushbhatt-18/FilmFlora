import { describe, expect, it } from 'vitest'
import { PROP_SCHEMA, TEXT_ANIMATIONS, TEXT_LOOPS } from '@engine/properties'
import { cuesFromWords, fitCues, formatSrt, formatVtt, parseSubtitles, parseTime, srtTime } from '@engine/subtitles'
import { activeWord, applyTextLoop, applyTextPreset, restState, staggered } from '@engine/text/animation'
import { fitTemplate, TITLE_TEMPLATES } from '@engine/text/templates'

describe('text animation', () => {
  it('every preset ends exactly at rest and starts hidden or displaced', () => {
    for (const p of TEXT_ANIMATIONS) {
      const end = restState()
      applyTextPreset(end, p, 1, 3)
      expect(end, p).toEqual(restState())
      const start = restState()
      applyTextPreset(start, p, 0, 3)
      if (p !== 'None') expect(start, p).not.toEqual(restState())
    }
  })
  it('every loop moves something', () => {
    for (const p of TEXT_LOOPS.filter((x) => x !== 'None')) {
      const moved = [0.1, 0.4, 0.9, 1.7, 2.6].some((t) => {
        const s = restState()
        applyTextLoop(s, p, t, 2)
        return JSON.stringify(s) !== JSON.stringify(restState())
      })
      expect(moved, p).toBe(true)
    }
  })
  it('staggers units in order and finishes them all', () => {
    for (const n of [1, 2, 7, 60]) {
      expect(staggered(0, n - 1, n)).toBe(0)
      for (let i = 0; i < n; i++) expect(staggered(1, i, n)).toBeCloseTo(1, 6)
      if (n > 1) expect(staggered(0.4, 0, n)).toBeGreaterThan(staggered(0.4, n - 1, n))
    }
  })
  it('follows word times, or spreads words over the clip', () => {
    expect(activeWord(['a', 'b', 'c'], [0, 1, 2], 3, 1.5)).toBe(1)
    expect(activeWord(['a', 'b'], [0.5, 1], 3, 0.2)).toBe(-1)
    const at = [0, 1, 2, 3.9].map((t) => activeWord(['one', 'two', 'three', 'four'], [], 4, t))
    expect(at[0]).toBe(0)
    expect(at[3]).toBe(3)
    expect([...at].sort()).toEqual(at)
  })
})

describe('title templates', () => {
  it('has at least 80 with unique ids and valid properties', () => {
    expect(TITLE_TEMPLATES.length).toBeGreaterThanOrEqual(80)
    expect(new Set(TITLE_TEMPLATES.map((t) => t.id)).size).toBe(TITLE_TEMPLATES.length)
    for (const t of TITLE_TEMPLATES)
      for (const [k, v] of Object.entries(t.props)) {
        const spec = PROP_SCHEMA[k as keyof typeof PROP_SCHEMA]
        expect(spec, `${t.id}.${k}`).toBeDefined()
        expect(typeof v, `${t.id}.${k}`).toBe(spec.type)
        if (spec.type === 'string' && spec.options) expect(spec.options, `${t.id}.${k}`).toContain(v)
        if (spec.type === 'number') expect((v as number) >= spec.min && (v as number) <= spec.max, `${t.id}.${k}=${v}`).toBe(true)
      }
  })
  it('keeps positions inside frames of other shapes', () => {
    const p = fitTemplate({ posX: -520, posY: 350, fontSize: 56 }, 1080, 1920)
    expect(Math.abs(p.posX as number)).toBeLessThan(540)
    expect(p.posY).toBe(622)
  })
})

describe('subtitles', () => {
  const srt = `1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hello</i> &amp; welcome\r\nsecond line\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nनमस्ते 👋\r\n`
  it('reads SRT with CRLF, tags and any script', () => {
    expect(parseSubtitles('\uFEFF' + srt)).toEqual([
      { start: 1, end: 2.5, text: 'Hello & welcome\nsecond line' },
      { start: 3, end: 4, text: 'नमस्ते 👋' }
    ])
  })
  it('reads VTT and tolerates missing blank lines and damaged cues', () => {
    const cues = parseSubtitles('WEBVTT\n\nNOTE hi\n\n00:01.000 --> 00:02.000 align:start\nOne\n00:bad --> 3\n\n2\n00:00:05.5 --> 00:00:06.000\nTwo\n3\n00:00:07.000 --> 00:00:08.000\nThree')
    expect(cues.map((c) => [c.start, c.text])).toEqual([[1, 'One\n00:bad --> 3'.replace('--> 3', '--> 3')], [5.5, 'Two'], [7, 'Three']])
    expect(() => parseSubtitles('just text')).toThrow()
  })
  it('round-trips through SRT and VTT', () => {
    const cues = [
      { start: 0, end: 1.234, text: 'A < B & C' },
      { start: 3661.5, end: 3662, text: 'two\nlines' }
    ]
    expect(parseSubtitles(formatVtt(cues))).toEqual(cues)
    expect(parseSubtitles(formatSrt(cues)).map((c) => c.start)).toEqual([0, 3661.5])
    expect(srtTime(3661.5)).toBe('01:01:01,500')
  })
  it('reads typed times', () => {
    expect(parseTime('1:02.5')).toBe(62.5)
    expect(parseTime('00:01:02,500')).toBe(62.5)
    expect(parseTime('7')).toBe(7)
    expect(parseTime('1:')).toBeNull()
    expect(parseTime('abc')).toBeNull()
  })
  it('snaps cues to frames without overlaps', () => {
    const r = fitCues([{ start: 1.01, end: 3, text: 'a' }, { start: 2, end: 2.001, text: 'gone' }, { start: 2.5, end: 4, text: 'b' }], 30)
    for (let i = 1; i < r.length; i++) expect(r[i].start).toBeGreaterThanOrEqual(r[i - 1].end - 1e-9)
    expect(r.map((c) => c.text)).toEqual(['a', 'b'])
  })
  it('groups words into captions at pauses, sentence ends and length', () => {
    const w = (text: string, start: number, end: number) => ({ text, start, end })
    const cues = cuesFromWords([w('Hi.', 0, 0.3), w('How', 0.4, 0.6), w('are', 0.6, 0.8), w('you', 2, 2.2)])
    expect(cues.map((c) => c.text)).toEqual(['Hi.', 'How are', 'you'])
    expect(cues[1].words).toEqual([0, 0.2])
    const long = cuesFromWords(Array.from({ length: 40 }, (_, i) => w('word', i * 0.2, i * 0.2 + 0.2)))
    expect(Math.max(...long.map((c) => c.text.length))).toBeLessThanOrEqual(42)
  })
})
