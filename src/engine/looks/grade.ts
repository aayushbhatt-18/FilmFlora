import type { Grade, Rgb } from '../effects/types'

/**
 * Turns a `Grade` (a look described by exposure, tints, contrast…) into a 3D
 * lookup table. Filters and the built-in LUTs are grades; imported .cube files
 * arrive as tables already. The GPU samples all three the same way.
 */

export interface Lut3D {
  /** Grid points per axis. */
  size: number
  /** size³ RGB triples, red fastest (the .cube order). */
  data: Float32Array
}

export const LUT_SIZE = 33

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const luma = (c: Rgb) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
const ZERO: Rgb = [0, 0, 0]

/** Applies a grade to one sRGB colour (0..1). */
export function applyGrade(rgb: Rgb, g: Grade): Rgb {
  let c: Rgb = [...rgb]
  const gain = Math.pow(2, g.exposure ?? 0)
  const temp = g.temperature ?? 0
  const tint = g.tint ?? 0
  // Exposure and white balance in (approximately) linear light.
  const wb: Rgb = [1 + 0.3 * temp, 1 - 0.25 * tint, 1 - 0.3 * temp]
  c = c.map((v, i) => Math.pow(Math.max(0, Math.pow(v, 2.2) * gain * wb[i]), 1 / 2.2)) as Rgb
  if (g.mono) {
    const m = c[0] * g.mono[0] + c[1] * g.mono[1] + c[2] * g.mono[2]
    c = [m, m, m]
  }
  if (g.hueShift) {
    // Rotation around the grey axis.
    const a = (g.hueShift * Math.PI) / 180
    const cos = Math.cos(a)
    const k = (1 - cos) / 3
    const s = Math.sin(a) / Math.sqrt(3)
    const [r, gr, b] = c
    c = [r * (cos + k) + gr * (k - s) + b * (k + s), r * (k + s) + gr * (cos + k) + b * (k - s), r * (k - s) + gr * (k + s) + b * (cos + k)]
  }
  if (g.tealOrange) {
    // Warm colours lean to orange, cool ones to teal, weighted by how colourful they already are.
    const warm = c[0] - c[2]
    const k = g.tealOrange * 0.22
    const w = Math.tanh(warm * 3)
    c = [c[0] + k * w * 0.8, c[1] + k * Math.abs(w) * 0.12, c[2] - k * w]
    const l = luma(c)
    c = [c[0] - k * 0.25 * (1 - smooth(0, 0.5, l)), c[1] + k * 0.08 * (1 - smooth(0, 0.5, l)), c[2] + k * 0.25 * (1 - smooth(0, 0.5, l))]
  }
  if (g.saturation) {
    const l = luma(c)
    c = c.map((v) => l + (v - l) * (1 + g.saturation!)) as Rgb
  }
  if (g.contrast) {
    // S-curve for added contrast (keeps ends in range), straight line for flattening.
    const k = g.contrast
    c = c.map((v) => (k > 0 ? v + (smooth(0, 1, v) - v) * k * 1.4 : 0.5 + (v - 0.5) * (1 + k))) as Rgb
  }
  if (g.gamma) c = c.map((v) => Math.pow(Math.max(0, v), g.gamma!)) as Rgb
  const l = clamp01(luma(c))
  const ws = 1 - smooth(0, 0.55, l)
  const wh = smooth(0.45, 1, l)
  const wm = 1 - Math.abs(l * 2 - 1)
  const st = g.shadowTint ?? ZERO
  const mt = g.midTint ?? ZERO
  const ht = g.highTint ?? ZERO
  c = c.map((v, i) => v + st[i] * ws + mt[i] * wm + ht[i] * wh) as Rgb
  const lo = g.fade ?? 0
  const hi = 1 - (g.roll ?? 0)
  return c.map((v) => clamp01(lo * 0.6 + clamp01(v) * (hi - lo * 0.6))) as Rgb
}

export function bakeGrade(g: Grade, size = LUT_SIZE): Lut3D {
  const data = new Float32Array(size * size * size * 3)
  let o = 0
  for (let b = 0; b < size; b++)
    for (let gr = 0; gr < size; gr++)
      for (let r = 0; r < size; r++) {
        const c = applyGrade([r / (size - 1), gr / (size - 1), b / (size - 1)], g)
        data[o++] = c[0]
        data[o++] = c[1]
        data[o++] = c[2]
      }
  return { size, data }
}

/** Trilinear lookup, the same maths the GPU sampler does. */
export function sampleLut(lut: Lut3D, rgb: Rgb): Rgb {
  const n = lut.size
  const p = rgb.map((v) => clamp01(v) * (n - 1))
  const i = p.map((v) => Math.min(n - 2, Math.floor(v)))
  const f = p.map((v, k) => v - i[k])
  const out: Rgb = [0, 0, 0]
  for (let k = 0; k < 8; k++) {
    const dr = k & 1
    const dg = (k >> 1) & 1
    const db = k >> 2
    const w = (dr ? f[0] : 1 - f[0]) * (dg ? f[1] : 1 - f[1]) * (db ? f[2] : 1 - f[2])
    const at = ((i[2] + db) * n * n + (i[1] + dg) * n + i[0] + dr) * 3
    for (let ch = 0; ch < 3; ch++) out[ch] += w * lut.data[at + ch]
  }
  return out
}

/** A CSS filter that roughly resembles a grade, for the CPU fallback renderer. */
export function gradeToCss(g: Grade): string {
  const parts: string[] = []
  if (g.mono) parts.push('grayscale(1)')
  if (g.mono && (g.midTint?.[0] ?? 0) > 0.08) parts.push('sepia(0.8)')
  if ((g.temperature ?? 0) > 0.05) parts.push(`sepia(${((g.temperature ?? 0) * 0.8).toFixed(2)})`)
  if ((g.temperature ?? 0) < -0.05 || g.hueShift) parts.push(`hue-rotate(${(-(Math.min(0, g.temperature ?? 0) * 30) + (g.hueShift ?? 0)).toFixed(0)}deg)`)
  if (g.saturation || g.tealOrange) parts.push(`saturate(${(1 + (g.saturation ?? 0) + (g.tealOrange ?? 0) * 0.2).toFixed(2)})`)
  const contrast = 1 + (g.contrast ?? 0) * 0.7 - (g.fade ?? 0)
  if (contrast !== 1) parts.push(`contrast(${contrast.toFixed(2)})`)
  const bright = Math.pow(2, (g.exposure ?? 0) * 0.6) * (1 + (1 - (g.gamma ?? 1)) * 0.6 + (g.fade ?? 0) * 0.4)
  if (bright !== 1) parts.push(`brightness(${bright.toFixed(2)})`)
  return parts.join(' ')
}
