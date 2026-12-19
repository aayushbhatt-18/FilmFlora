import type { AnimationItem, LottiePlayer } from 'lottie-web'

/**
 * Imported Lottie (.json) animations as stickers. The player is the "light"
 * canvas build, which has no expression support and therefore never evaluates
 * code from a file. It is loaded on first use and only ever asked for exact
 * frames, so playback and export show the same picture.
 */

/** The parts of a Lottie file this module relies on. */
export interface LottieData {
  w: number
  h: number
  fr: number
  ip: number
  op: number
  layers: unknown[]
  nm?: string
}

interface Entry {
  data: LottieData
  canvas: HTMLCanvasElement
  item: AnimationItem | null
  frame: number
}

const entries = new Map<string, Entry>()
let player: Promise<LottiePlayer> | null = null
let onReady: () => void = () => undefined
/** Called when an animation becomes drawable (the preview repaints). */
export const onLottieReady = (fn: () => void): void => void (onReady = fn)

const SIZE = 720

/** Checks that parsed JSON is a Lottie animation. Throws a readable error if not. */
export function checkLottie(v: unknown): LottieData {
  const d = v as Partial<LottieData> | null
  const n = (x: unknown) => typeof x === 'number' && Number.isFinite(x)
  if (!d || typeof d !== 'object' || !Array.isArray(d.layers) || !n(d.w) || !n(d.h) || !n(d.fr) || !n(d.ip) || !n(d.op)) throw new Error("This isn't a Lottie animation")
  if (d.w! <= 0 || d.h! <= 0 || d.fr! <= 0 || d.op! <= d.ip!) throw new Error('The animation is empty')
  return d as LottieData
}

/** Makes an animation available as sticker `lottie:<id>`. */
export async function registerLottie(id: string, data: LottieData): Promise<void> {
  if (entries.has(id)) return
  const k = SIZE / Math.max(data.w, data.h)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(data.w * k))
  canvas.height = Math.max(1, Math.round(data.h * k))
  const entry: Entry = { data, canvas, item: null, frame: -1 }
  entries.set(id, entry)
  player ??= import('lottie-web/build/player/lottie_light_canvas').then((m) => m.default)
  const lottie = await player
  // The player edits the data it is given: keep ours clean for saving the project.
  const item = lottie.loadAnimation({
    container: undefined as unknown as Element,
    renderer: 'canvas',
    loop: false,
    autoplay: false,
    animationData: structuredClone(data),
    rendererSettings: { context: canvas.getContext('2d')!, clearCanvas: true, preserveAspectRatio: 'xMidYMid meet' }
  })
  entry.item = item
  onReady()
}

export function drawLottie(ctx: CanvasRenderingContext2D, id: string, t: number, size: number): void {
  const e = entries.get(id)
  if (!e?.item) return
  const { data, canvas } = e
  const length = data.op - data.ip
  const frame = (((t * data.fr) % length) + length) % length
  if (e.frame !== frame) {
    e.item.goToAndStop(frame, true)
    e.frame = frame
  }
  const k = size / Math.max(data.w, data.h)
  ctx.drawImage(canvas, (-data.w * k) / 2, (-data.h * k) / 2, data.w * k, data.h * k)
}
