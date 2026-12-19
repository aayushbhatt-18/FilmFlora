/** Timecode helpers. Frame counts use the rounded integer frame rate (e.g. 29.97 → 30). */

const pad = (n: number, width = 2): string => String(n).padStart(width, '0')

export function frameRate(fps: number): number {
  return Math.max(1, Math.round(fps))
}

export function snapToFrame(seconds: number, fps: number): number {
  const f = frameRate(fps)
  return Math.round(seconds * f) / f
}

/**
 * HH:MM:SS:FF of the frame that is on screen at `seconds`: frame k covers
 * [k/fps, (k+1)/fps), so this floors (with a tiny tolerance for float error),
 * matching the picture the preview shows.
 */
export function formatTimecode(seconds: number, fps: number): string {
  const f = frameRate(fps)
  const totalFrames = Math.max(0, Math.floor(seconds * f + 1e-6))
  const ff = totalFrames % f
  const totalSeconds = Math.floor(totalFrames / f)
  const ss = totalSeconds % 60
  const mm = Math.floor(totalSeconds / 60) % 60
  const hh = Math.floor(totalSeconds / 3600)
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}:${pad(ff)}`
}

/** Compact duration label for clip cards: "0:07", "1:02:03". */
export function formatDuration(seconds: number): string {
  const total = Math.max(0, Math.round(seconds))
  const s = total % 60
  const m = Math.floor(total / 60) % 60
  const h = Math.floor(total / 3600)
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`
}

/** Ruler label, coarser than a full timecode: "00:00", "01:30", "1:00:00". */
export function formatRulerLabel(seconds: number, fps: number, showFrames: boolean): string {
  const f = frameRate(fps)
  const totalFrames = Math.round(seconds * f)
  const totalSeconds = Math.floor(totalFrames / f)
  const ss = totalSeconds % 60
  const mm = Math.floor(totalSeconds / 60) % 60
  const hh = Math.floor(totalSeconds / 3600)
  const base = hh > 0 ? `${hh}:${pad(mm)}:${pad(ss)}` : `${pad(mm)}:${pad(ss)}`
  return showFrames ? `${base}:${pad(totalFrames % f)}` : base
}
