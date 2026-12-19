import type { Clip } from '@shared/project'
import { getBool, getNum, getStr } from './properties'

/**
 * Corrections made to a clip's picture before colour and effects: lens
 * correction, chroma key and Auto Enhance. This module turns the clip's
 * settings into the numbers the PREP shader uses.
 */

// ------------------------------------------------------------ lens correction

/** Barrel distortion of typical lenses at full strength: r_src = r·(1 + k1·r² + k2·r⁴), r = 1 at the corners. */
const LENSES: Record<string, [number, number]> = {
  'Generic Wide': [-0.2, 0.02],
  'Action Cam 4K': [-0.32, 0.06],
  'Action Cam 2.7K': [-0.26, 0.04],
  'Drone 24mm': [-0.1, 0.01],
  'Phone Ultra-Wide': [-0.16, 0.02]
}

/** The (k1, k2) that straighten the clip's lens, or null. The result always fills the frame: its corners come from inside the source. */
export function lensWarp(clip: Clip): [number, number] | null {
  if (!getBool(clip, 'lensCorrection')) return null
  const level = getNum(clip, 'lensLevel') / 50
  if (level <= 0) return null
  const [k1, k2] = LENSES[getStr(clip, 'lensModel')] ?? LENSES['Generic Wide']
  return [k1 * level, k2 * level]
}

// ------------------------------------------------------------ chroma key

export interface KeyParams {
  /** Key colour's chroma (Cb, Cr), −0.5..0.5. */
  cb: number
  cr: number
  /** Chroma distance below which a pixel is fully transparent, and the width of the soft edge after it. */
  inner: number
  soft: number
  spill: number
}

export const hexRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace('#', '').slice(0, 6).padEnd(6, '0'), 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export const chromaOf = (r: number, g: number, b: number): [number, number] => {
  const y = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return [(b - y) / 1.8556, (r - y) / 1.5748]
}

export function keyParams(clip: Clip): KeyParams | null {
  if (!getBool(clip, 'chromaKey')) return null
  const [cb, cr] = chromaOf(...hexRgb(getStr(clip, 'keyColor')))
  return {
    cb,
    cr,
    // Scaled to the key's own saturation, so a dull screen works with the same settings as a vivid one.
    inner: (getNum(clip, 'keyTolerance') / 100) * Math.max(0.12, Math.hypot(cb, cr)) * 1.2,
    soft: 0.004 + (getNum(clip, 'keyFeather') / 100) * 0.35,
    spill: getNum(clip, 'keySpill') / 100
  }
}

/** Opacity the key gives a colour; the same maths as the shader (for tests). */
export function keyAlpha(k: KeyParams, r: number, g: number, b: number): number {
  const [cb, cr] = chromaOf(r, g, b)
  const t = Math.min(1, Math.max(0, (Math.hypot(cb - k.cb, cr - k.cr) - k.inner) / k.soft))
  return t * t * (3 - 2 * t)
}

// ------------------------------------------------------------ auto enhance

export interface Enhance {
  /** Input black and white per channel (levels + white balance). */
  lo: [number, number, number]
  hi: [number, number, number]
  gamma: number
  sat: number
}

/** Finds levels, white balance, brightness and saturation for a picture (RGBA bytes). Null when it is (almost) one flat colour. */
export function analyzeEnhance(rgba: ArrayLike<number>): Enhance | null {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)]
  const n = Math.floor(rgba.length / 4)
  if (n === 0) return null
  let satSum = 0
  for (let i = 0; i < n * 4; i += 4) {
    for (let c = 0; c < 3; c++) hist[c][rgba[i + c]]++
    const mx = Math.max(rgba[i], rgba[i + 1], rgba[i + 2])
    const mn = Math.min(rgba[i], rgba[i + 1], rgba[i + 2])
    satSum += mx > 12 ? (mx - mn) / mx : 0
  }
  const at = (h: Uint32Array, q: number) => {
    let sum = 0
    for (let v = 0; v < 256; v++) if ((sum += h[v]) >= q * n) return v / 255
    return 1
  }
  const lows = hist.map((h) => at(h, 0.005))
  const highs = hist.map((h) => at(h, 0.995))
  const lowAll = Math.min(...lows)
  const highAll = Math.max(...highs)
  if (highAll - lowAll < 0.06) return null
  // Half per channel (neutralises a colour cast), half shared (keeps the mood of a sunset).
  const lo = lows.map((v) => Math.min(0.25, (v + lowAll) / 2)) as Enhance['lo']
  const hi = highs.map((v) => Math.max(0.55, (v + highAll) / 2)) as Enhance['hi']
  const mid = hist.map((h, c) => (at(h, 0.5) - lo[c]) / (hi[c] - lo[c]))
  const m = Math.min(0.95, Math.max(0.05, 0.3 * mid[0] + 0.6 * mid[1] + 0.1 * mid[2]))
  // Move the median towards middle grey, gently: night scenes should stay night.
  const gamma = Math.min(1.5, Math.max(0.65, Math.pow(Math.log(0.46) / Math.log(m), 0.6)))
  const sat = Math.min(1.35, Math.max(1, 1 + (0.38 - satSum / n) * 0.9))
  return { lo, hi, gamma, sat }
}

export const formatEnhance = (e: Enhance): string => [...e.lo, ...e.hi, e.gamma, e.sat].map((v) => Number(v.toFixed(4))).join(',')
export function parseEnhance(s: string): Enhance | null {
  const v = s.split(',').map(Number)
  if (v.length !== 8 || !v.every(Number.isFinite)) return null
  return { lo: [v[0], v[1], v[2]], hi: [v[3], v[4], v[5]], gamma: v[6], sat: v[7] }
}
export const enhanceOf = (clip: Clip): (Enhance & { amount: number }) | null => {
  if (!getBool(clip, 'autoEnhance')) return null
  const e = parseEnhance(getStr(clip, 'enhanceFit'))
  const amount = getNum(clip, 'enhanceAmount') / 100
  return e && amount > 0 ? { ...e, amount } : null
}
