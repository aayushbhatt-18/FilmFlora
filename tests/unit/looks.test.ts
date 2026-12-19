import { describe, expect, it } from 'vitest'
import { applyHsl, applyWheels, colorStats, curveFn, matchColors, parseCurve, wheelRgb } from '@engine/colorPro'
import { EFFECTS, FILTERS, paramSpec, TRANSITIONS } from '@engine/effects/registry'
import { parseCube, writeCube } from '@engine/looks/cube'
import { applyGrade, bakeGrade, sampleLut } from '@engine/looks/grade'
import { BUILT_IN_LUTS, lutById } from '@engine/looks/library'

type Rgb = [number, number, number]
const near = (a: readonly number[], b: readonly number[], eps: number) => a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThanOrEqual(eps))

describe('preset registry', () => {
  it('has the presets of Phase 6, with unique names and valid parameters', () => {
    expect(EFFECTS.size).toBe(47)
    expect(TRANSITIONS.size).toBe(40)
    expect(FILTERS.size).toBe(40)
    expect(BUILT_IN_LUTS).toHaveLength(30)
    for (const map of [EFFECTS, TRANSITIONS, FILTERS]) expect(new Set([...map.values()].map((m) => m.name)).size).toBe(map.size)
    for (const id of EFFECTS.keys()) expect(FILTERS.has(id)).toBe(false)
    expect(paramSpec('fx.pixelate.size')).toMatchObject({ type: 'number', default: 24 })
    expect(paramSpec('fx.nope.size')).toBeUndefined()
  })
})

describe('LUTs', () => {
  it('a neutral grade is the identity, and baking matches the recipe', () => {
    near(applyGrade([0.2, 0.5, 0.8], {}), [0.2, 0.5, 0.8], 1e-6)
    const g = { contrast: 0.2, temperature: 0.2 }
    near(sampleLut(bakeGrade(g), [0.3, 0.55, 0.7]), applyGrade([0.3, 0.55, 0.7], g), 0.01)
  })
  it('every built-in table stays in range', () => {
    for (const { id } of BUILT_IN_LUTS) expect(lutById(id)!.data.every((v) => v >= 0 && v <= 1)).toBe(true)
  })
  it('.cube files survive a round trip and bad ones are refused', () => {
    const lut = bakeGrade({ saturation: 0.3 }, 5)
    const back = parseCube(writeCube(lut, 'My look'))
    expect(back).toMatchObject({ title: 'My look', size: 5 })
    near(Array.from(back.data), Array.from(lut.data), 1e-5)
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0\n')).toThrow(/Expected 8/)
    expect(() => parseCube('hello')).toThrow(/not a .cube/)
  })
})

describe('advanced colour', () => {
  it('curves pass through their points without overshoot', () => {
    const f = curveFn(parseCurve('0,0;0.4,0.8;0.6,0.8;1,1'))
    expect(f(0.4)).toBeCloseTo(0.8)
    for (let x = 0; x <= 1; x += 0.01) expect(f(x)).toBeLessThanOrEqual(1 + 1e-9)
    expect(f(0.5)).toBeCloseTo(0.8)
  })
  it('centred wheels change nothing; gain towards red lifts red', () => {
    const z: Rgb = [0, 0, 0]
    near(applyWheels([0.2, 0.5, 0.8], { lift: z, gamma: z, gain: z }), [0.2, 0.5, 0.8], 1e-9)
    const c = applyWheels([0.5, 0.5, 0.5], { lift: z, gamma: z, gain: wheelRgb(60, 0, 0) })
    expect(c[0]).toBeGreaterThan(c[1])
  })
  it('HSL changes only its own colours and leaves greys alone', () => {
    const bands = Array.from({ length: 8 }, (): Rgb => [0, 0, 0])
    near(applyHsl([0.8, 0.3, 0.2], bands), [0.8, 0.3, 0.2], 1e-4)
    bands[0] = [0, -1, 0]
    const red = applyHsl([0.9, 0.1, 0.1], bands)
    near([red[0]], [red[1]], 1e-3)
    near(applyHsl([0.1, 0.1, 0.9], bands), [0.1, 0.1, 0.9], 1e-4)
    near(applyHsl([0.5, 0.5, 0.5], bands), [0.5, 0.5, 0.5], 1e-6)
  })
  it('Color Match gives the clip the mean colour of the reference', () => {
    const img = (f: (i: number) => number[]) => Array.from({ length: 400 }, (_, i) => [...f(i), 255]).flat()
    const a = colorStats(img((i) => [60 + (i % 50), 80 + ((i * 7) % 60), 100 + ((i * 3) % 40)]))!
    const b = colorStats(img((i) => [150 + (i % 70), 110 + ((i * 7) % 30), 70 + ((i * 3) % 50)]))!
    const { m, o } = matchColors(a, b)
    near([0, 1, 2].map((r) => m[r * 3] * a.mean[0] + m[r * 3 + 1] * a.mean[1] + m[r * 3 + 2] * a.mean[2] + o[r]), b.mean, 1e-6)
  })
})
