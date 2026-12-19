/** Scene cuts and highlights from simple per-frame measurements. */

export const SCENE_VALUES = 4
const BINS = 8

/** Measures how much each small RGB frame differs from the one before. */
export class SceneMeter {
  private luma: Float32Array | null = null
  private hist: Float32Array | null = null
  constructor(
    private w: number,
    private h: number
  ) {}

  /** [change of picture and colour, plain change, detail, brightness], each 0..1. */
  next(rgb: Uint8Array): [number, number, number, number] {
    const { w, h } = this
    const n = w * h
    const luma = new Float32Array(n)
    const hist = new Float32Array(BINS ** 3)
    let mean = 0
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const l = (0.2126 * rgb[j] + 0.7152 * rgb[j + 1] + 0.0722 * rgb[j + 2]) / 255
      luma[i] = l
      mean += l / n
      hist[(rgb[j] >> 5) * BINS * BINS + (rgb[j + 1] >> 5) * BINS + (rgb[j + 2] >> 5)] += 1 / n
    }
    let detail = 0
    for (let y = 1; y < h; y++) for (let x = 1; x < w; x++) detail += Math.abs(luma[y * w + x] - luma[y * w + x - 1]) + Math.abs(luma[y * w + x] - luma[(y - 1) * w + x])
    detail = Math.min(1, (detail / n) * 4)
    const prev = this.luma
    const ph = this.hist
    this.luma = luma
    this.hist = hist
    if (!prev || !ph) return [0, 0, detail, mean]
    let colour = 0
    for (let k = 0; k < hist.length; k++) colour += Math.abs(hist[k] - ph[k]) / 2
    // A pan changes many pixels but not the picture: compare at the best small shift.
    let best = Infinity
    let still = 0
    for (const dy of [0, -3, 3])
      for (const dx of [0, -2, 2, -5, 5, -9, 9]) {
        let sum = 0
        let c = 0
        for (let y = Math.max(0, dy); y < Math.min(h, h + dy); y += 2)
          for (let x = Math.max(0, dx); x < Math.min(w, w + dx); x += 2) {
            sum += Math.abs(luma[y * w + x] - prev[(y - dy) * w + x - dx])
            c++
          }
        const m = sum / Math.max(1, c)
        if (dx === 0 && dy === 0) still = m
        best = Math.min(best, m)
      }
    return [Math.min(1, colour * 0.6 + Math.min(1, best * 4) * 0.4), Math.min(1, still * 6), detail, mean]
  }
}

/**
 * Frames (index into `data`) at which a new shot starts. `sensitivity` 0..100:
 * higher finds softer cuts. A cut must stand out from its surroundings, so
 * fast action is not cut to pieces.
 */
export function findCuts(data: Float32Array, fps: number, sensitivity: number, minSeconds = 0.5): number[] {
  const n = data.length / SCENE_VALUES
  const v = (i: number) => data[i * SCENE_VALUES]
  const floor = 0.5 - 0.0042 * sensitivity // 0.5 .. 0.08
  const around = Math.max(3, Math.round(fps * 0.35))
  const min = Math.max(1, Math.round(minSeconds * fps))
  const cuts: { i: number; s: number }[] = []
  for (let i = min; i <= n - min; i++) {
    const s = v(i)
    if (s < floor) continue
    let sum = 0
    let c = 0
    let peak = true
    for (let k = -around; k <= around; k++) {
      if (k === 0 || i + k < 1 || i + k >= n) continue
      sum += v(i + k)
      c++
      if (Math.abs(k) <= 2 && (v(i + k) > s || (v(i + k) === s && k < 0))) peak = false
    }
    if (!peak || s < (c ? sum / c : 0) * 2.5) continue
    const last = cuts[cuts.length - 1]
    if (!last || i - last.i >= min) cuts.push({ i, s })
    else if (s > last.s) cuts[cuts.length - 1] = { i, s }
  }
  return cuts.map((c) => c.i)
}

export interface Moment {
  /** Seconds from the start of the analysed part. */
  from: number
  to: number
}

/** Each value's position among all values (0..1), so quiet footage is judged like loud footage. */
function rank(a: Float64Array): Float64Array {
  const s = Float64Array.from(a).sort()
  if (s[s.length - 1] - s[0] < 1e-6) return new Float64Array(a.length)
  return a.map((x) => {
    let l = 0
    let r = s.length
    while (l < r) {
      const m = (l + r) >> 1
      if (s[m] < x) l = m + 1
      else r = m
    }
    return l / s.length
  })
}

/**
 * Picks the liveliest moments of footage until `target` seconds are filled:
 * loud (relative to the rest), moving, detailed and not too dark. A moment
 * never runs across a cut. Returned in their original order.
 */
export function pickHighlights(o: { data: Float32Array; fps: number; cuts: readonly number[]; loud?: (t0: number, t1: number) => number; target: number }): Moment[] {
  const n = o.data.length / SCENE_VALUES
  const total = n / o.fps
  if (o.target >= total) return [{ from: 0, to: total }]
  const step = 0.25
  const cells = Math.max(1, Math.floor(total / step))
  const move = new Float64Array(cells)
  const detail = new Float64Array(cells)
  const loud = new Float64Array(cells)
  const cutFrames = new Set(o.cuts)
  for (let c = 0; c < cells; c++) {
    const a = Math.floor(c * step * o.fps)
    const b = Math.max(a + 1, Math.min(n, Math.floor((c + 1) * step * o.fps)))
    for (let i = a; i < b; i++) {
      const k = i * SCENE_VALUES
      if (!cutFrames.has(i)) move[c] += o.data[k + 1] / (b - a)
      detail[c] += (o.data[k + 2] * (o.data[k + 3] < 0.06 ? 0.2 : 1)) / (b - a)
    }
    loud[c] = o.loud?.(c * step, (c + 1) * step) ?? 0
  }
  const [m, d, l] = [rank(move), rank(detail), rank(loud)]
  const score = move.map((_, c) => m[c] * 0.4 + l[c] * 0.45 + d[c] * 0.15)
  // Shot number of every cell; a cell that contains a cut belongs to the shot before it and ends it.
  const shot = move.map((_, c) => o.cuts.filter((k) => k / o.fps <= c * step + 1e-6).length)

  const piece = Math.max(1.5, Math.min(6, o.target / 6))
  const len = Math.round(piece / step)
  const windows: { c: number; len: number; s: number }[] = []
  for (let c = 0; c < cells; c++) {
    let k = 0
    let s = 0
    while (k < len && c + k < cells && shot[c + k] === shot[c]) s += score[c + k++]
    if (k * step >= Math.min(1, piece * 0.6)) windows.push({ c, len: k, s: (s / k) * (0.7 + (0.3 * k) / len) })
  }
  windows.sort((a, b) => b.s - a.s)
  const used = new Uint8Array(cells)
  const picked: { c: number; len: number }[] = []
  let left = Math.round(o.target / step)
  for (const w of windows) {
    if (left < 1) break
    const k = Math.min(w.len, left)
    if ((k * step < 0.75 && picked.length > 0) || used.subarray(w.c, w.c + k).some(Boolean)) continue
    used.fill(1, w.c, w.c + k)
    picked.push({ c: w.c, len: k })
    left -= k
  }
  // Let the chosen moments run a little longer (or start earlier) to fill what is left.
  for (let grew = true; left > 0 && grew; ) {
    grew = false
    for (const p of picked) {
      if (left < 1) break
      const end = p.c + p.len
      if (end < cells && !used[end] && shot[end] === shot[end - 1]) {
        used[end] = 1
        p.len++
      } else if (p.c > 0 && !used[p.c - 1] && shot[p.c - 1] === shot[p.c]) {
        used[--p.c] = 1
        p.len++
      } else continue
      left--
      grew = true
    }
  }
  picked.sort((a, b) => a.c - b.c)
  // Neighbouring moments of the same shot become one.
  const out: { c: number; len: number }[] = []
  for (const p of picked) {
    const last = out[out.length - 1]
    if (last && last.c + last.len === p.c && shot[p.c] === shot[p.c - 1]) last.len += p.len
    else out.push({ ...p })
  }
  return out.map((p) => ({ from: p.c * step, to: (p.c + p.len) * step }))
}
