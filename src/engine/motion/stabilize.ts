/**
 * Turns measured camera motion into a steady picture: the camera's path is
 * smoothed, and each frame is shifted, turned and scaled by the difference.
 */

/** Camera motion of consecutive frames: [dx, dy, rot, ln(scale)] per frame; dx and dy in picture heights. */
export interface CameraMotion {
  fps: number
  /** Source frame index of the first entry. */
  first: number
  data: Float32Array
}

/** Picture-space correction: sample the source at  centre + scale·R(rot)·(p − centre)·1/zoom + (dx, dy), in picture heights. */
export interface Correction {
  dx: number
  dy: number
  rot: number
  scale: number
  zoom: number
}

/** Biggest enlargement used to hide the moving borders. */
export const MAX_ZOOM = 1.6

export class Stabilizer {
  /** Correction per frame: [dx, dy, rot, scale]. */
  private readonly fix: Float32Array
  readonly zoom: number
  readonly frames: number

  /** `level` 0..1 sets how long the smoothing looks ahead and back; `aspect` is width / height; from/to limit the zoom to frames in use. */
  constructor(private readonly motion: CameraMotion, level: number, aspect: number, from = -Infinity, to = Infinity) {
    const n = motion.data.length / 4
    this.frames = n
    const path = [new Float64Array(n), new Float64Array(n), new Float64Array(n), new Float64Array(n)]
    for (let i = 1; i < n; i++) for (let c = 0; c < 4; c++) path[c][i] = path[c][i - 1] + motion.data[i * 4 + c]
    const sigma = Math.max(0.5, (0.08 + level * 1.4) * motion.fps)
    const smooth = path.map((p) => gaussian(p, sigma))
    this.fix = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      // The path says where the content went; showing it at the smooth path means sampling at path − smooth.
      this.fix[i * 4] = path[0][i] - smooth[0][i]
      this.fix[i * 4 + 1] = path[1][i] - smooth[1][i]
      this.fix[i * 4 + 2] = path[2][i] - smooth[2][i]
      this.fix[i * 4 + 3] = Math.exp(path[3][i] - smooth[3][i])
    }
    let zoom = 1
    const lo = Math.max(0, Math.floor(from * motion.fps) - motion.first)
    const hi = Math.min(n - 1, Math.ceil(to * motion.fps) - motion.first)
    for (let i = lo; i <= hi; i++) zoom = Math.max(zoom, this.zoomFor(i, aspect))
    this.zoom = Math.min(MAX_ZOOM, zoom)
    if (zoom > MAX_ZOOM) {
      // Very shaky footage: correct only as much as the zoom can hide.
      for (let i = lo; i <= hi; i++) {
        let k = 1
        for (let t = 0; t < 12 && this.zoomFor(i, aspect, k) > MAX_ZOOM; t++) k *= 0.8
        if (k === 1) continue
        this.fix[i * 4] *= k
        this.fix[i * 4 + 1] *= k
        this.fix[i * 4 + 2] *= k
        this.fix[i * 4 + 3] = Math.pow(this.fix[i * 4 + 3], k)
      }
    }
  }

  /** Enlargement that keeps frame i's corners inside the picture. */
  private zoomFor(i: number, aspect: number, k = 1): number {
    const tx = Math.abs(this.fix[i * 4]) * k
    const ty = Math.abs(this.fix[i * 4 + 1]) * k
    const rot = this.fix[i * 4 + 2] * k
    const s = Math.pow(this.fix[i * 4 + 3], k)
    const c = Math.abs(Math.cos(rot)) * s
    const d = Math.abs(Math.sin(rot)) * s
    const hx = aspect / 2
    const hy = 0.5
    return Math.max((c * hx + d * hy) / Math.max(0.05, hx - tx), (d * hx + c * hy) / Math.max(0.05, hy - ty))
  }

  /** Correction at a source time (seconds). */
  at(time: number): Correction {
    const i = Math.min(this.frames - 1, Math.max(0, Math.floor(time * this.motion.fps + 1e-6) - this.motion.first)) * 4
    return { dx: this.fix[i], dy: this.fix[i + 1], rot: this.fix[i + 2], scale: this.fix[i + 3], zoom: this.zoom }
  }
}

/** Gaussian smoothing that mirrors the ends, so the start and end of a shot don't drift. */
function gaussian(p: Float64Array, sigma: number): Float64Array {
  const n = p.length
  const out = new Float64Array(n)
  const r = Math.min(Math.ceil(sigma * 2.5), Math.max(1, n - 1))
  const w = Float64Array.from({ length: r + 1 }, (_, k) => Math.exp(-(k * k) / (2 * sigma * sigma)))
  // Reflected about the end point, so a steady pan keeps its slope.
  const at = (i: number) => (i < 0 ? 2 * p[0] - p[Math.min(n - 1, -i)] : i >= n ? 2 * p[n - 1] - p[Math.max(0, 2 * (n - 1) - i)] : p[i])
  for (let i = 0; i < n; i++) {
    let s = w[0] * p[i]
    let ws = w[0]
    for (let k = 1; k <= r; k++) {
      s += w[k] * (at(i - k) + at(i + k))
      ws += 2 * w[k]
    }
    out[i] = s / ws
  }
  return out
}
