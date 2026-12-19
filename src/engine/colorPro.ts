import type { Clip } from '@shared/project'
import { getNum, getStr, type PropKey } from './properties'

/**
 * The advanced half of the Color tab: lift/gamma/gain wheels, RGB curves,
 * per-hue HSL and Color Match. As in colorAdjust.ts, the TypeScript functions
 * document and test the maths and `PRO_GLSL` is their GPU twin.
 */

type Rgb = [number, number, number]
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const smooth = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

// ------------------------------------------------------------ colour wheels

export const WHEELS = ['lift', 'gamma', 'gain'] as const
export type Wheel = (typeof WHEELS)[number]
export const WHEEL_LABELS: Record<Wheel, string> = { lift: 'Lift', gamma: 'Gamma', gain: 'Gain' }

/** Wheel position (x right, y up, −100..100) and level → per-channel offsets around 0. */
export function wheelRgb(x: number, y: number, level: number): Rgb {
  // Hue angles: red at 0°, green at 120°, blue at 240°.
  const h = Math.sqrt(3) / 2
  return [(x + level) / 100, (-x / 2 + y * h + level) / 100, (-x / 2 - y * h + level) / 100]
}

export function wheelValues(clip: Clip): Record<Wheel, Rgb> | null {
  const out = {} as Record<Wheel, Rgb>
  let any = false
  for (const w of WHEELS) {
    const [x, y, l] = (['X', 'Y', 'L'] as const).map((a) => getNum(clip, `${w}${a}` as PropKey))
    if (x || y || l) any = true
    out[w] = wheelRgb(x, y, l)
  }
  return any ? out : null
}

export function applyWheels(c: Rgb, w: Record<Wheel, Rgb>): Rgb {
  return c.map((v, i) => {
    const lifted = v * (1 + 0.5 * w.gain[i]) + 0.25 * w.lift[i] * (1 - v)
    return clamp01(Math.pow(Math.max(0, lifted), Math.pow(2, -w.gamma[i])))
  }) as Rgb
}

// ------------------------------------------------------------ curves

export const CURVES = ['curveM', 'curveR', 'curveG', 'curveB'] as const
export type CurveKey = (typeof CURVES)[number]
export type CurvePoint = [x: number, y: number]
export const IDENTITY_CURVE = '0,0;1,1'

/** 'x,y;x,y;…' → points sorted by x, inside 0..1. Falls back to the identity. */
export function parseCurve(s: string): CurvePoint[] {
  const pts = s
    .split(';')
    .map((p) => p.split(',').map(Number) as CurvePoint)
    .filter((p) => p.length === 2 && p.every(Number.isFinite))
    .map(([x, y]): CurvePoint => [clamp01(x), clamp01(y)])
    .sort((a, b) => a[0] - b[0])
  return pts.length >= 2 ? pts : [[0, 0], [1, 1]]
}
export const formatCurve = (pts: readonly CurvePoint[]): string =>
  pts
    .map(([x, y]) => `${+x.toFixed(4)},${+y.toFixed(4)}`)
    .join(';')

/** Smooth monotone interpolation (Fritsch–Carlson): never overshoots between points. */
export function curveFn(pts: readonly CurvePoint[]): (x: number) => number {
  const n = pts.length
  const d: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / Math.max(1e-6, pts[i + 1][0] - pts[i][0]))
  const m = pts.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2))
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = m[i + 1] = 0
      continue
    }
    const a = m[i] / d[i]
    const b = m[i + 1] / d[i]
    const s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * d[i]
      m[i + 1] = t * b * d[i]
    }
  }
  return (x) => {
    if (x <= pts[0][0]) return pts[0][1]
    if (x >= pts[n - 1][0]) return pts[n - 1][1]
    let i = 0
    while (x > pts[i + 1][0]) i++
    const h = Math.max(1e-6, pts[i + 1][0] - pts[i][0])
    const t = (x - pts[i][0]) / h
    const t2 = t * t
    const t3 = t2 * t
    return (2 * t3 - 3 * t2 + 1) * pts[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * pts[i + 1][1] + (t3 - t2) * h * m[i + 1]
  }
}

export const CURVE_SAMPLES = 256

/** The clip's curves as a 256-entry RGBA table (master first, then each channel), or null when all are straight. */
export function curveTable(clip: Clip): { key: string; data: Float32Array } | null {
  const s = CURVES.map((k) => getStr(clip, k))
  if (s.every((v) => v === IDENTITY_CURVE)) return null
  const [master, ...channels] = s.map((v) => curveFn(parseCurve(v)))
  const data = new Float32Array(CURVE_SAMPLES * 4)
  for (let i = 0; i < CURVE_SAMPLES; i++) {
    const v = clamp01(master(i / (CURVE_SAMPLES - 1)))
    channels.forEach((f, ch) => (data[i * 4 + ch] = clamp01(f(v))))
    data[i * 4 + 3] = 1
  }
  return { key: s.join('|'), data }
}

// ------------------------------------------------------------ HSL

export const HSL_BANDS = [
  { id: 'Red', hue: 0 },
  { id: 'Orange', hue: 30 },
  { id: 'Yellow', hue: 60 },
  { id: 'Green', hue: 120 },
  { id: 'Aqua', hue: 180 },
  { id: 'Blue', hue: 230 },
  { id: 'Purple', hue: 275 },
  { id: 'Magenta', hue: 320 }
] as const
export type HslBand = (typeof HSL_BANDS)[number]['id']
export const hslKey = (band: HslBand, what: 'H' | 'S' | 'L'): PropKey => `hsl${band}${what}` as PropKey

/** Per band [hue, saturation, luminance] in −1..1, or null when untouched. */
export function hslValues(clip: Clip): Rgb[] | null {
  let any = false
  const out = HSL_BANDS.map((b) => {
    const v = (['H', 'S', 'L'] as const).map((w) => getNum(clip, hslKey(b.id, w)) / 100) as Rgb
    if (v.some((x) => x !== 0)) any = true
    return v
  })
  return any ? out : null
}

function rgbToHsl([r, g, b]: Rgb): Rgb {
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (d < 1e-6) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1) + 1e-6)
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}
function hslToRgb([h, s, l]: Rgb): Rgb {
  const c = (1 - Math.abs(2 * l - 1)) * s
  return [0, 4, 2].map((o) => l + c * (clamp01(Math.abs((((h / 60 + o) % 6) + 6) % 6 - 3) - 1) - 0.5)) as Rgb
}

/** Adjusts colours by hue. Bands blend into each other; greys are left alone. */
export function applyHsl(c: Rgb, bands: Rgb[]): Rgb {
  const [h, s, l] = rgbToHsl(c)
  const adj: Rgb = [0, 0, 0]
  for (let i = 0; i < 8; i++) {
    const a = HSL_BANDS[i].hue
    const next = i === 7 ? 360 : HSL_BANDS[i + 1].hue
    if (h < a || h >= next) continue
    const t = smooth(0, 1, (h - a) / (next - a))
    for (let k = 0; k < 3; k++) adj[k] = bands[i][k] * (1 - t) + bands[(i + 1) % 8][k] * t
  }
  const chroma = Math.max(...c) - Math.min(...c)
  const w = smooth(0.02, 0.15, chroma)
  return hslToRgb([(h + adj[0] * 30 * w + 360) % 360, clamp01(s * (1 + adj[1] * w)), clamp01(l + adj[2] * 0.3 * w * Math.min(1, s * 1.5))])
}

// ------------------------------------------------------------ Color Match

/** Linear colour transform out = m·c + o (row-major). */
export interface ColorMatch {
  m: number[]
  o: Rgb
}
export const formatMatch = (c: ColorMatch): string => [...c.m, ...c.o].map((v) => +v.toFixed(5)).join(',')
export function parseMatch(s: string): ColorMatch | null {
  const v = s.split(',').map(Number)
  return v.length === 12 && v.every(Number.isFinite) ? { m: v.slice(0, 9), o: v.slice(9) as Rgb } : null
}

interface Stats {
  mean: Rgb
  cov: number[]
}

/** Mean and covariance of the opaque, not-quite-black pixels of an RGBA image (letterbox bars would skew them). */
export function colorStats(rgba: ArrayLike<number>): Stats | null {
  const mean: Rgb = [0, 0, 0]
  const cov = new Array(9).fill(0)
  let n = 0
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i + 3 < rgba.length; i += 4) {
      if (rgba[i + 3] < 128 || rgba[i] + rgba[i + 1] + rgba[i + 2] < 12) continue
      if (pass === 0) {
        n++
        for (let k = 0; k < 3; k++) mean[k] += rgba[i + k] / 255
      } else {
        const d = [0, 1, 2].map((k) => rgba[i + k] / 255 - mean[k])
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) cov[r * 3 + c] += (d[r] * d[c]) / n
      }
    }
    if (pass === 0) {
      if (n < 16) return null
      for (let k = 0; k < 3; k++) mean[k] /= n
    }
  }
  return { mean, cov }
}

const mul3 = (a: number[], b: number[]) => {
  const r = new Array(9).fill(0)
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j]
  return r
}

/** f applied to the eigenvalues of a symmetric 3×3 matrix (Jacobi rotations). */
function symFn(m: number[], f: (v: number) => number): number[] {
  const a = [...m]
  let v = [1, 0, 0, 0, 1, 0, 0, 0, 1]
  for (let sweep = 0; sweep < 24; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      const apq = a[p * 3 + q]
      if (Math.abs(apq) < 1e-14) continue
      const th = 0.5 * Math.atan2(2 * apq, a[q * 3 + q] - a[p * 3 + p])
      const c = Math.cos(th)
      const s = Math.sin(th)
      const R = [1, 0, 0, 0, 1, 0, 0, 0, 1]
      R[p * 3 + p] = c
      R[q * 3 + q] = c
      R[p * 3 + q] = s
      R[q * 3 + p] = -s
      const Rt = [R[0], R[3], R[6], R[1], R[4], R[7], R[2], R[5], R[8]]
      const next = mul3(mul3(Rt, a), R)
      for (let i = 0; i < 9; i++) a[i] = next[i]
      v = mul3(v, R)
    }
  }
  const out = new Array(9).fill(0)
  for (let k = 0; k < 3; k++) {
    const e = f(a[k * 3 + k])
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out[i * 3 + j] += e * v[i * 3 + k] * v[j * 3 + k]
  }
  return out
}

/**
 * The gentlest linear transform that gives `from` the mean and covariance of
 * `to` (Monge–Kantorovich): T = A^-½ (A^½ B A^½)^½ A^-½.
 */
export function matchColors(from: Stats, to: Stats): ColorMatch {
  // A little variance on every axis keeps flat pictures from being blown up.
  const reg = (c: number[]) => c.map((v, i) => v + (i % 4 === 0 ? 4e-4 : 0))
  const A = reg(from.cov)
  const B = reg(to.cov)
  const half = symFn(A, (v) => Math.sqrt(Math.max(v, 1e-9)))
  const inv = symFn(A, (v) => 1 / Math.sqrt(Math.max(v, 1e-9)))
  const m = mul3(mul3(inv, symFn(mul3(mul3(half, B), half), (v) => Math.sqrt(Math.max(v, 0)))), inv)
  const o = [0, 1, 2].map((i) => to.mean[i] - (m[i * 3] * from.mean[0] + m[i * 3 + 1] * from.mean[1] + m[i * 3 + 2] * from.mean[2])) as Rgb
  return { m, o }
}

/** Uniforms: u_matchAmt/u_matchM/u_matchO, u_lift/u_gammaW/u_gainW, u_curves (256×1), u_hsl[8], u_lut/u_lutAmt. */
export const PRO_GLSL = /* glsl */ `
uniform float u_matchAmt;
uniform mat3 u_matchM;
uniform vec3 u_matchO;
uniform bool u_wheels;
uniform vec3 u_lift, u_gammaW, u_gainW;
uniform bool u_useCurves;
uniform sampler2D u_curves;
uniform bool u_useHsl;
uniform vec3 u_hsl[8];
uniform float u_lutAmt;
uniform highp sampler3D u_lut;

vec3 sampleLut(highp sampler3D lut, vec3 c) {
  float n = float(textureSize(lut, 0).x);
  return texture(lut, (clamp(c, 0.0, 1.0) * (n - 1.0) + 0.5) / n).rgb;
}
vec3 applyWheels(vec3 c) {
  c = c * (1.0 + 0.5 * u_gainW) + 0.25 * u_lift * (1.0 - c);
  return clamp(pow(max(c, 0.0), exp2(-u_gammaW)), 0.0, 1.0);
}
vec3 applyCurves(vec3 c) {
  vec3 x = (clamp(c, 0.0, 1.0) * 255.0 + 0.5) / 256.0;
  return vec3(texture(u_curves, vec2(x.r, 0.5)).r, texture(u_curves, vec2(x.g, 0.5)).g, texture(u_curves, vec2(x.b, 0.5)).b);
}
vec3 applyHsl(vec3 c) {
  float mx = max(max(c.r, c.g), c.b), mn = min(min(c.r, c.g), c.b), d = mx - mn, l = (mx + mn) * 0.5;
  if (d < 1e-5) return c;
  float s = d / (1.0 - abs(2.0 * l - 1.0) + 1e-6);
  float h = 60.0 * (mx == c.r ? mod((c.g - c.b) / d + 6.0, 6.0) : mx == c.g ? (c.b - c.r) / d + 2.0 : (c.r - c.g) / d + 4.0);
  const float H[9] = float[9](0.0, 30.0, 60.0, 120.0, 180.0, 230.0, 275.0, 320.0, 360.0);
  vec3 adj = vec3(0.0);
  for (int i = 0; i < 8; i++) {
    if (h < H[i] || h >= H[i + 1]) continue;
    adj = mix(u_hsl[i], u_hsl[(i + 1) % 8], smoothstep(0.0, 1.0, (h - H[i]) / (H[i + 1] - H[i])));
  }
  float w = smoothstep(0.02, 0.15, d);
  h = mod(h + adj.x * 30.0 * w + 360.0, 360.0) / 60.0;
  float s2 = clamp(s * (1.0 + adj.y * w), 0.0, 1.0);
  float l2 = clamp(l + adj.z * 0.3 * w * min(1.0, s * 1.5), 0.0, 1.0);
  vec3 p = clamp(abs(mod(h + vec3(0.0, 4.0, 2.0), 6.0) - 3.0) - 1.0, 0.0, 1.0);
  return l2 + (1.0 - abs(2.0 * l2 - 1.0)) * s2 * (p - 0.5);
}
/** Everything after the basic adjustments. */
vec3 proColor(vec3 c) {
  if (u_wheels) c = applyWheels(c);
  if (u_useCurves) c = applyCurves(c);
  if (u_useHsl) c = applyHsl(c);
  if (u_lutAmt > 0.0) c = mix(c, sampleLut(u_lut, c), u_lutAmt);
  return c;
}
`
