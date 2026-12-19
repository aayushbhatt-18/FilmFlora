/**
 * The one requestAnimationFrame loop of the preview.
 *
 * Each frame first runs the tickers (the transport advances the playhead from
 * the audio clock), then the painters, so the picture drawn in a frame always
 * matches the playhead set in the same frame — no one-frame lag between the
 * clock and the image. The loop sleeps when nothing is playing and nothing
 * asked for a repaint.
 */

type Fn = (now: number) => void

const tickers = new Set<Fn>()
const painters = new Set<Fn>()
let dirty = false
let keepAlive = 0
let raf = 0

let lastFrameAt = 0
let interval = 1000 / 60

function frame(now: number): void {
  raf = 0
  // Smoothed display frame interval (refresh rate), used to aim at the frame being presented.
  if (lastFrameAt && now - lastFrameAt < 100) interval += (now - lastFrameAt - interval) * 0.1
  lastFrameAt = now
  for (const t of tickers) t(now)
  if (dirty) {
    dirty = false
    for (const p of painters) p(now)
  }
  // A ticker/painter may already have woken the loop for the next frame: never schedule twice.
  if ((keepAlive > 0 || dirty) && !raf) raf = requestAnimationFrame(frame)
}

function wake(): void {
  if (!raf) raf = requestAnimationFrame(frame)
}

/** Asks for a repaint on the next frame. */
export function invalidate(): void {
  dirty = true
  wake()
}

export function addTicker(fn: Fn): () => void {
  tickers.add(fn)
  return () => tickers.delete(fn)
}

export function addPainter(fn: Fn): () => void {
  painters.add(fn)
  return () => painters.delete(fn)
}

/** Keeps the loop running every frame (while playing). Returns a release function. */
export function holdLoop(): () => void {
  keepAlive++
  wake()
  let released = false
  return () => {
    if (released) return
    released = true
    keepAlive--
  }
}

/** Smoothed display refresh interval in milliseconds. */
export function frameInterval(): number {
  return interval
}
