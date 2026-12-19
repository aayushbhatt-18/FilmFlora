/** Auto Reframe: a calm virtual camera that keeps the subject in a narrower (or wider) frame. */

export interface SubjectTrack {
  rate: number
  from: number
  /** Per sample: x, y, w, h, confidence. */
  data: Float32Array
}
export type CameraSpeed = 'Slow' | 'Normal' | 'Fast'

export interface ReframePoint {
  /** Source seconds. */
  t: number
  /** Point of the picture (fractions) to put in the middle of the frame. */
  x: number
  y: number
}

const SIGMA: Record<CameraSpeed, number> = { Slow: 1.4, Normal: 0.7, Fast: 0.3 }

/**
 * Where the camera looks over time, shot by shot. Samples are smoothed by
 * confidence within each shot; at a cut the camera jumps. `visW`/`visH` is
 * the share of the picture that fits into the new frame, so the view never
 * leaves the picture. `cuts` are source times.
 */
export function reframePath(track: SubjectTrack, cuts: readonly number[], visW: number, visH: number, speed: CameraSpeed): ReframePoint[][] {
  const n = track.data.length / 5
  const time = (i: number) => track.from + i / track.rate
  const shots: number[][] = []
  for (let i = 0; i < n; i++) {
    if (i === 0 || cuts.some((c) => time(i) >= c - 1e-6 && time(i - 1) < c - 1e-6)) shots.push([])
    shots[shots.length - 1].push(i)
  }
  const at = (i: number, k: number) => track.data[i * 5 + k]
  const keep = (v: number, vis: number) => (vis >= 1 ? 0.5 : Math.min(1 - vis / 2, Math.max(vis / 2, v)))
  const sigma = SIGMA[speed] * track.rate
  const reach = Math.ceil(sigma * 3)
  return shots.map((idx) => {
    const sure = idx.reduce((s, i) => s + at(i, 4), 0) / idx.length
    const pts = idx.map((i, k) => {
      // Nothing recognisable in this shot: stay in the middle.
      if (sure < 0.1) return { t: time(i), x: 0.5, y: 0.5 }
      let w = 0
      let x = 0
      let y = 0
      for (let m = Math.max(0, k - reach); m <= Math.min(idx.length - 1, k + reach); m++) {
        const g = Math.exp(-((m - k) ** 2) / (2 * sigma * sigma)) * (at(idx[m], 4) + 1e-4)
        w += g
        x += g * at(idx[m], 0)
        y += g * at(idx[m], 1)
      }
      return { t: time(i), x: keep(x / w, visW), y: keep(y / w, visH) }
    })
    // Small movements look nervous: hold still instead.
    for (const [k, vis] of [['x', visW], ['y', visH]] as const) {
      const lo = Math.min(...pts.map((p) => p[k]))
      const hi = Math.max(...pts.map((p) => p[k]))
      if (hi - lo < vis * 0.12) for (const p of pts) p[k] = (lo + hi) / 2
    }
    return pts
  })
}
