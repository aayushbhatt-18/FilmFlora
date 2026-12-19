import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { deflateRaw } from 'node:zlib'
import type { InferenceSession, Tensor } from 'onnxruntime-node'
import type { CutPoint, MaskPicture, MatteSpec, SubjectResult } from '@shared/ai'
import type { ProbeResult } from '@shared/media'
import { blobOf, corePoints, deflicker, overlap, resample, type Gray } from '@engine/ai/mask'
import { writeMatteIndex } from '@engine/ai/matteFile'
import { decodeFrames } from '../media/analysis'

/**
 * Picture recognition with ONNX Runtime: portrait mattes (MODNet), object
 * cutouts (SlimSAM) and finding the main subject (U²-Net small). Runs in the
 * AI worker process, on the GPU where the system offers it.
 */

type Ort = typeof import('onnxruntime-node')
let ort: Ort | null = null
const load = async (): Promise<Ort> => {
  if (!ort) {
    const m = await import('onnxruntime-node')
    ort = (m as unknown as { default?: Ort }).default ?? m
    ort.env.logLevel = 'error'
  }
  return ort
}

const sessions = new Map<string, Promise<InferenceSession>>()
/** Opens a model once; falls back to the CPU when the GPU can't run it. */
function session(path: string): Promise<InferenceSession> {
  let s = sessions.get(path)
  if (!s) {
    s = (async () => {
      const { InferenceSession: S } = await load()
      const gpu = process.env['FILMFLORA_AI_CPU'] ? [] : process.platform === 'win32' ? ['dml'] : process.platform === 'darwin' ? ['coreml'] : []
      for (const ep of gpu) {
        try {
          return await S.create(path, { executionProviders: [ep, 'cpu'], logSeverityLevel: 3 })
        } catch {
          /* no usable GPU: the CPU does it */
        }
      }
      return S.create(path, { executionProviders: ['cpu'], logSeverityLevel: 3 })
    })()
    sessions.set(path, s)
    s.catch(() => sessions.delete(path))
  }
  return s
}

export interface VisionSource {
  ffmpeg: string
  file: string
  probe: Pick<ProbeResult, 'width' | 'height' | 'fps' | 'duration'>
}
export interface Hooks {
  signal?: AbortSignal
  onProgress?: (p: number) => void
}

/** RGB bytes to a normalised planar tensor, optionally padded to W × H. */
async function toTensor(rgb: Uint8Array, w: number, h: number, mean: number[], std: number[], W = w, H = h): Promise<Tensor> {
  const { Tensor: T } = await load()
  const d = new Float32Array(3 * W * H)
  for (let c = 0; c < 3; c++) {
    const k = 1 / (255 * std[c])
    const o = mean[c] / std[c]
    for (let y = 0; y < h; y++) {
      let i = y * w * 3 + c
      let j = c * W * H + y * W
      for (let x = 0; x < w; x++, i += 3, j++) d[j] = rgb[i] * k - o
    }
  }
  return new T('float32', d, [1, 3, H, W])
}

const shape = (s: VisionSource) => ({ width: s.probe.width || 16, height: s.probe.height || 9, fps: s.probe.fps && s.probe.fps > 0 ? s.probe.fps : 30 })
const frameAt = (t: number, fps: number) => Math.max(0, Math.floor(t * fps + 1e-3))
const stopIfCanceled = (h: Hooks) => {
  if (h.signal?.aborted) throw new Error('Canceled')
}

/** Decodes frames and hands them to an async consumer one at a time, holding only a short run of them in memory. */
async function eachFrame(src: VisionSource, fps: number, first: number, count: number, w: number, h: number, handle: (rgb: Uint8Array, i: number) => Promise<void>, hooks: Hooks): Promise<number> {
  const RUN = Math.max(8, Math.min(150, Math.floor(200e6 / (w * h * 3))))
  let done = 0
  while (done < count) {
    const batch: Uint8Array[] = []
    const want = Math.min(RUN, count - done)
    await decodeFrames(src, fps, first + done, want, { w, h, bytes: 3, pix: 'rgb24' }, (d) => void batch.push(d.slice()), hooks.signal)
    for (const [k, b] of batch.entries()) {
      stopIfCanceled(hooks)
      await handle(b, done + k)
    }
    done += batch.length
    if (batch.length < want) break
  }
  return done
}

// ------------------------------------------------------------ matte files

const deflate = promisify(deflateRaw)

class MatteWriter {
  private offsets: number[] = [0]
  private out
  private failed: Error | null = null
  constructor(
    private dir: string,
    private meta: { w: number; h: number; fps: number; first: number }
  ) {
    this.out = createWriteStream(join(dir, 'matte.bin.part'))
    this.out.on('error', (e) => (this.failed = e))
  }
  async add(d: Uint8Array): Promise<void> {
    const z = await deflate(d, { level: 4 })
    if (this.failed) throw this.failed
    this.offsets.push(this.offsets[this.offsets.length - 1] + z.length)
    if (!this.out.write(z)) await new Promise((r) => this.out.once('drain', r))
  }
  async finish(): Promise<void> {
    await new Promise<void>((res, rej) => this.out.end((e?: Error | null) => (e ? rej(e) : res())))
    if (this.failed) throw this.failed
    if (this.offsets.length < 2) throw new Error('No frames could be read from this part of the video')
    await rename(join(this.dir, 'matte.bin.part'), join(this.dir, 'matte.bin'))
    // The index comes last: a matte exists only once it is complete.
    await writeFile(join(this.dir, 'index.bin.part'), Buffer.from(writeMatteIndex({ ...this.meta, offsets: Uint32Array.from(this.offsets) }).buffer))
    await rename(join(this.dir, 'index.bin.part'), join(this.dir, 'index.bin'))
  }
  async drop(): Promise<void> {
    await new Promise<void>((r) => this.out.close(() => r()))
    await rm(join(this.dir, 'matte.bin.part'), { force: true })
  }
}

// ------------------------------------------------------------ portraits

async function portraitMask(model: string, rgb: Uint8Array, w: number, h: number): Promise<Uint8Array> {
  const s = await session(model)
  const r = await s.run({ [s.inputNames[0]]: await toTensor(rgb, w, h, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]) })
  return Uint8Array.from(r[s.outputNames[0]].data as Float32Array, (v) => Math.round(Math.min(1, Math.max(0, v)) * 255))
}

/** Network size: about 672 pixels on the long side, in multiples of 32. */
export function portraitSize(width: number, height: number): { w: number; h: number } {
  const k = 672 / Math.max(width, height)
  const m = (v: number) => Math.max(64, Math.round((v * k) / 32) * 32)
  return { w: m(width), h: m(height) }
}

// ------------------------------------------------------------ objects

const SAM = 1024
const MEAN = [0.485, 0.456, 0.406]
const STD = [0.229, 0.224, 0.225]

interface Encoded {
  emb: Tensor
  pos: Tensor
}
export interface SamModel {
  encoder: string
  decoder: string
}

async function encode(m: SamModel, rgb: Uint8Array, w: number, h: number): Promise<Encoded> {
  const s = await session(m.encoder)
  const r = await s.run({ pixel_values: await toTensor(rgb, w, h, MEAN, STD, SAM, SAM) })
  return { emb: r['image_embeddings'], pos: r['image_positional_embeddings'] }
}

/** The mask for some clicks. With `like`, the candidate most similar to that earlier mask wins. */
async function decode(m: SamModel, e: Encoded, points: readonly CutPoint[], w: number, h: number, out: { w: number; h: number }, like?: Gray): Promise<Gray> {
  const { Tensor: T } = await load()
  const s = await session(m.decoder)
  const n = points.length
  const r = await s.run({
    input_points: new T('float32', Float32Array.from(points.flatMap((p) => [p.x * w, p.y * h])), [1, 1, n, 2]),
    input_labels: new T('int64', BigInt64Array.from(points.map((p) => (p.keep ? 1n : 0n))), [1, 1, n]),
    image_embeddings: e.emb,
    image_positional_embeddings: e.pos
  })
  const iou = r['iou_scores'].data as Float32Array
  const logits = r['pred_masks'].data as Float32Array
  const N = 256
  const part = { x: 0, y: 0, w: (w / SAM) * N, h: (h / SAM) * N }
  let best: { mask: Gray; score: number } | null = null
  for (let k = 0; k < iou.length; k++) {
    const mask: Gray = { w: out.w, h: out.h, d: new Uint8Array(out.w * out.h) }
    resample(logits.subarray(k * N * N, (k + 1) * N * N), N, part, out.w, out.h, (i, v) => (mask.d[i] = Math.round(255 / (1 + Math.exp(-v)))))
    const score = like ? overlap(mask, like) + iou[k] * 0.2 : iou[k]
    if (!best || score > best.score) best = { mask, score }
  }
  return best!.mask
}

const samSize = (width: number, height: number) => {
  const k = SAM / Math.max(width, height)
  return { w: Math.max(16, Math.round((width * k) / 2) * 2), h: Math.max(16, Math.round((height * k) / 2) * 2) }
}

/** Follows one object from frame to frame by "clicking" on the core of its last mask. */
class ObjectCutter {
  private last: Gray
  private place
  private move = { x: 0, y: 0 }
  private lost = 0
  constructor(
    private model: SamModel,
    private w: number,
    private h: number,
    start: Gray,
    private avoid: CutPoint[]
  ) {
    this.last = start
    this.place = blobOf(start)
  }

  /** True when a "not this" click is not (nearly) covered by the object now. */
  private clear(p: CutPoint): boolean {
    const { w, h, d } = this.last
    const r = Math.round(w * 0.03)
    const cx = Math.round(p.x * w)
    const cy = Math.round(p.y * h)
    for (let y = Math.max(0, cy - r); y <= Math.min(h - 1, cy + r); y++) for (let x = Math.max(0, cx - r); x <= Math.min(w - 1, cx + r); x++) if (d[y * w + x] >= 128) return false
    return true
  }

  async next(rgb: Uint8Array): Promise<Uint8Array> {
    const inside = (v: number) => Math.min(0.999, Math.max(0.001, v))
    const core = corePoints(this.last, 3).map((p) => ({ ...p, x: inside(p.x + this.move.x), y: inside(p.y + this.move.y) }))
    if (core.length === 0) return this.last.d
    const mask = await decode(this.model, await encode(this.model, rgb, this.w, this.h), [...core, ...this.avoid.filter((p) => this.clear(p))], this.w, this.h, this.last, this.last)
    const b = blobOf(mask)
    // A sudden jump in size means the network latched on to something else, or the object is hidden: keep looking from the last good mask.
    const ok = !!b && !!this.place && b.area < this.place.area * 2.2 && b.area > this.place.area * 0.35
    if (!ok && this.lost < 12) {
      this.lost++
      return this.last.d
    }
    this.lost = 0
    this.move = ok ? { x: (b.x - this.place!.x) * 0.8, y: (b.y - this.place!.y) * 0.8 } : { x: 0, y: 0 }
    this.place = b
    this.last = mask
    return mask.d
  }
}

/** The last looked-at frame: more clicks on it are answered at once. */
let looked: { key: string; data: Encoded } | null = null

/** The mask of the clicked object on one frame. */
export async function objectMask(src: VisionSource, model: SamModel, at: number, points: CutPoint[], hooks: Hooks = {}): Promise<MaskPicture> {
  const { width, height, fps } = shape(src)
  const { w, h } = samSize(width, height)
  const key = `${src.file}|${frameAt(at, fps)}`
  if (looked?.key !== key) {
    const got: Uint8Array[] = []
    await decodeFrames(src, fps, frameAt(at, fps), 1, { w, h, bytes: 3, pix: 'rgb24' }, (d) => void got.push(d.slice()), hooks.signal)
    if (!got[0]) throw new Error('This frame could not be read')
    looked = { key, data: await encode(model, got[0], w, h) }
  }
  const mask = await decode(model, looked.data, points, w, h, { w: w / 2, h: h / 2 })
  return { w: mask.w, h: mask.h, data: mask.d }
}

// ------------------------------------------------------------ jobs

/** Makes the masks of a part of a video and stores them in `dir`. */
export async function makeMatte(src: VisionSource, spec: MatteSpec, models: { portrait?: string; object?: SamModel }, dir: string, hooks: Hooks = {}): Promise<void> {
  const { width, height, fps } = shape(src)
  const first = frameAt(spec.from, fps)
  const count = Math.max(1, Math.ceil((spec.to - spec.from) * fps))
  const report = hooks.onProgress ?? (() => undefined)
  await mkdir(dir, { recursive: true })
  const size = spec.kind === 'portrait' ? portraitSize(width, height) : samSize(width, height)
  const out = spec.kind === 'portrait' ? size : { w: size.w / 2, h: size.h / 2 }
  const writer = new MatteWriter(dir, { ...out, fps, first })
  try {
    // Each mask is written once its neighbours are known, so flicker can be removed.
    const near: (Uint8Array | null)[] = [null, null]
    const push = async (m: Uint8Array) => {
      const [a, b] = near
      if (b) await writer.add(a ? deflicker(a, b, m) : b)
      near[0] = b
      near[1] = m
    }
    if (spec.kind === 'portrait') {
      await eachFrame(src, fps, first, count, size.w, size.h, async (rgb, i) => {
        await push(await portraitMask(models.portrait!, rgb, size.w, size.h))
        report((i + 1) / count)
      }, hooks)
    } else {
      const model = models.object!
      const at = Math.min(first + count - 1, Math.max(first, frameAt(spec.at, fps)))
      const start = await objectMask(src, model, (at + 0.01) / fps, spec.points, hooks)
      const g: Gray = { w: start.w, h: start.h, d: start.data }
      const avoid = spec.points.filter((p) => !p.keep)
      let done = 0
      const before: Uint8Array[] = []
      const back = new ObjectCutter(model, size.w, size.h, g, avoid)
      // Backwards from the clicked frame, in runs that fit in memory.
      for (let hi = at; hi > first; hi -= 60) {
        const lo = Math.max(first, hi - 60)
        const part: Uint8Array[] = []
        await decodeFrames(src, fps, lo, hi - lo, { ...size, bytes: 3, pix: 'rgb24' }, (d) => void part.push(d.slice()), hooks.signal)
        for (const f of part.reverse()) {
          stopIfCanceled(hooks)
          before.push(await back.next(f))
          report(++done / count)
        }
      }
      for (const m of before.reverse()) await push(m)
      await push(start.data)
      const ahead = new ObjectCutter(model, size.w, size.h, g, avoid)
      await eachFrame(src, fps, at + 1, first + count - at - 1, size.w, size.h, async (rgb) => {
        await push(await ahead.next(rgb))
        report(++done / count)
      }, hooks)
    }
    if (near[1]) await writer.add(near[1])
    await writer.finish()
  } catch (err) {
    await writer.drop()
    throw err
  }
}

/** Looks for the main subject a few times per second. */
export async function findSubjects(src: VisionSource, model: string, from: number, to: number, rate: number, hooks: Hooks = {}): Promise<SubjectResult> {
  const S = 320
  const s = await session(model)
  const first = Math.max(0, Math.floor(from * rate))
  const count = Math.max(1, Math.ceil(to * rate) - first)
  const data = new Float32Array(count * 5)
  const n = await eachFrame(src, rate, first, count, S, S, async (rgb, i) => {
    // The network expects pictures stretched to their brightest value.
    let peak = 1
    for (const v of rgb) if (v > peak) peak = v
    const lit = peak === 255 ? rgb : Uint8Array.from(rgb, (v) => (v * 255) / peak)
    const r = await s.run({ [s.inputNames[0]]: await toTensor(lit, S, S, MEAN, STD) })
    const m = (r[s.outputNames[0]].data as Float32Array).subarray(0, S * S)
    const b = blobOf({ w: S, h: S, d: Uint8Array.from(m, (v) => Math.round(Math.min(1, Math.max(0, v)) * 255)) }, 110)
    // How sure: neither a speck nor the whole picture.
    if (b) data.set([b.x, b.y, b.w, b.h, b.area > 0.002 && b.area < 0.85 ? Math.min(1, 0.4 + b.area * 6) : 0.05], i * 5)
    else data.set([0.5, 0.5, 1, 1, 0], i * 5)
    hooks.onProgress?.((i + 1) / count)
  }, hooks)
  if (n === 0) throw new Error('No frames could be read from this part of the video')
  return { rate, from: first / rate, data: data.slice(0, n * 5) }
}
