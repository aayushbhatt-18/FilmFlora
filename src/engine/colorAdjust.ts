import type { Clip } from '@shared/project'
import { getNum } from './properties'

/**
 * The Color tab's basic adjustments as one deterministic per-pixel function.
 * `adjustColor` here and `ADJUST_GLSL` below implement the same maths: the
 * TypeScript version documents it and is unit-tested; the GLSL version runs
 * on the GPU in preview and export.
 */

export interface ColorParams {
  exposure: number
  brightness: number
  contrast: number
  saturation: number
  vibrance: number
  temperature: number
  tint: number
  highlights: number
  shadows: number
  whites: number
  blacks: number
  vignette: number
}

const KEYS = ['exposure', 'brightness', 'contrast', 'saturation', 'vibrance', 'temperature', 'tint', 'highlights', 'shadows', 'whites', 'blacks', 'vignette'] as const

/** Inspector values (−100..100, vignette 0..100) → shader parameters (−1..1, vignette 0..1). */
export function colorParams(clip: Clip): ColorParams {
  const out = {} as ColorParams
  for (const k of KEYS) out[k] = getNum(clip, k) / 100
  return out
}

export const isNeutral = (p: ColorParams): boolean => KEYS.every((k) => k === 'vignette' || p[k] === 0)

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
const linearToSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** Adjusts one straight-alpha sRGB colour (0..1). */
export function adjustColor(rgb: [number, number, number], p: ColorParams): [number, number, number] {
  // Exposure (±2 stops) and white balance work on linear light.
  let c = rgb.map(srgbToLinear)
  const gain = Math.pow(2, 2 * p.exposure)
  c = [c[0] * gain * (1 + 0.25 * p.temperature), c[1] * gain * (1 - 0.25 * p.tint), c[2] * gain * (1 - 0.25 * p.temperature)]
  c = c.map((v) => linearToSrgb(Math.max(0, v)))
  // Levels: blacks lift/crush the black point, whites move the white point.
  const bp = -0.15 * p.blacks
  const wp = 1 - 0.15 * p.whites
  c = c.map((v) => (v - bp) / (wp - bp))
  // Brightness is a gamma curve (keeps black and white anchored).
  const gamma = Math.exp(-0.7 * p.brightness)
  c = c.map((v) => Math.pow(Math.max(0, v), gamma))
  c = c.map((v) => (v - 0.5) * (1 + p.contrast) + 0.5)
  let l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  const tone = 0.25 * p.shadows * (1 - smoothstep(0, 0.5, l)) + 0.25 * p.highlights * smoothstep(0.5, 1, l)
  c = c.map((v) => v + tone)
  l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]
  c = c.map((v) => l + (v - l) * (1 + p.saturation))
  const sat = Math.max(...c) - Math.min(...c)
  const vib = 1 + p.vibrance * (1 - clamp01(sat))
  c = c.map((v) => l + (v - l) * vib)
  return [clamp01(c[0]), clamp01(c[1]), clamp01(c[2])]
}

/** Vignette darkening factor at a clip-local position (x, y in −0.5..0.5). */
export function vignetteFactor(x: number, y: number, amount: number): number {
  return 1 - amount * smoothstep(0.3, 0.75, Math.hypot(x, y))
}

/** GLSL twin of `adjustColor` / `vignetteFactor` (uniform names match ColorParams with a `u_` prefix). */
export const ADJUST_GLSL = /* glsl */ `
uniform float u_exposure, u_brightness, u_contrast, u_saturation, u_vibrance, u_temperature, u_tint, u_highlights, u_shadows, u_whites, u_blacks, u_vignette;

vec3 srgbToLinear(vec3 c) { return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 linearToSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }

vec3 adjustColor(vec3 rgb) {
  vec3 c = srgbToLinear(rgb);
  float gain = exp2(2.0 * u_exposure);
  c *= gain * vec3(1.0 + 0.25 * u_temperature, 1.0 - 0.25 * u_tint, 1.0 - 0.25 * u_temperature);
  c = linearToSrgb(max(c, 0.0));
  float bp = -0.15 * u_blacks;
  float wp = 1.0 - 0.15 * u_whites;
  c = (c - bp) / (wp - bp);
  c = pow(max(c, 0.0), vec3(exp(-0.7 * u_brightness)));
  c = (c - 0.5) * (1.0 + u_contrast) + 0.5;
  const vec3 W = vec3(0.2126, 0.7152, 0.0722);
  float l = dot(c, W);
  c += 0.25 * u_shadows * (1.0 - smoothstep(0.0, 0.5, l)) + 0.25 * u_highlights * smoothstep(0.5, 1.0, l);
  l = dot(c, W);
  c = l + (c - l) * (1.0 + u_saturation);
  float sat = max(max(c.r, c.g), c.b) - min(min(c.r, c.g), c.b);
  c = l + (c - l) * (1.0 + u_vibrance * (1.0 - clamp(sat, 0.0, 1.0)));
  return clamp(c, 0.0, 1.0);
}

float vignetteFactor(vec2 local) {
  return 1.0 - u_vignette * smoothstep(0.3, 0.75, length(local));
}
`
