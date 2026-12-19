import type { AnalysisResult, AnalysisSpec } from '@shared/analysis'
import type { ProbeResult } from '@shared/media'
import { CameraTracker, ObjectTracker, type Frame } from '@engine/motion/track'
import { SCENE_VALUES, SceneMeter } from '@engine/ai/scenes'
import { AbortError, run } from './process'

/**
 * Video analysis. FFmpeg decodes small greyscale frames into a pipe and the
 * algorithms in src/engine look at them one by one. Runs in a worker thread
 * (analysis.worker.ts); plain functions here so tests can call them directly.
 */

export interface AnalysisJob {
  ffmpeg: string
  file: string
  probe: Pick<ProbeResult, 'width' | 'height' | 'fps' | 'duration'>
  spec: AnalysisSpec
}

interface Hooks {
  signal?: AbortSignal
  onProgress?: (p: number) => void
}

export interface FrameFormat {
  w: number
  h: number
  /** Bytes per pixel of the raw format. */
  bytes: number
  pix: 'gray' | 'rgb24'
}

export function fitSize(width: number, height: number, long: number): { w: number; h: number } {
  const k = Math.min(1, long / Math.max(width, height))
  return { w: Math.max(16, Math.round((width * k) / 2) * 2), h: Math.max(16, Math.round((height * k) / 2) * 2) }
}

/** Decodes frames `first`.. (at the file's frame rate, or `fps`) and calls `onFrame` with each, in order. The buffer is reused: copy it to keep it. */
export async function decodeFrames(job: Pick<AnalysisJob, 'ffmpeg' | 'file'>, fps: number, first: number, count: number, f: FrameFormat, onFrame: (d: Uint8Array, index: number) => void, signal?: AbortSignal): Promise<number> {
  const size = f.w * f.h * f.bytes
  const buf = new Uint8Array(size)
  let fill = 0
  let n = 0
  // A little before the frame's time, so rounding in the container can't skip it.
  const ss = Math.max(0, (first - 0.3) / fps)
  // prettier-ignore
  const args = ['-v', 'error', '-nostdin', '-ss', ss.toFixed(6), '-i', job.file, '-map', '0:v:0', '-an', '-sn',
    '-vf', `fps=${fps},scale=${f.w}:${f.h}:flags=area,format=${f.pix}`, '-frames:v', String(count), '-f', 'rawvideo', 'pipe:1']
  await run(job.ffmpeg, args, {
    signal,
    onStdout: (chunk) => {
      let at = 0
      while (at < chunk.length) {
        const take = Math.min(size - fill, chunk.length - at)
        buf.set(chunk.subarray(at, at + take), fill)
        fill += take
        at += take
        if (fill === size) {
          fill = 0
          if (!signal?.aborted) onFrame(buf, n)
          n++
        }
      }
    }
  })
  if (signal?.aborted) throw new AbortError()
  return n
}

/** Longest stretch tracked backwards (its frames have to be kept in memory). */
const MAX_BACK = 2400

export async function analyze(job: AnalysisJob, hooks: Hooks = {}): Promise<AnalysisResult> {
  const { spec, probe } = job
  const fps = probe.fps && probe.fps > 0 ? probe.fps : 30
  const width = probe.width ?? 16
  const height = probe.height ?? 9
  const frameAt = (t: number) => Math.max(0, Math.floor(t * fps + 1e-6))
  const report = hooks.onProgress ?? (() => undefined)

  if (spec.kind === 'scenes') {
    const { w, h } = fitSize(width, height, 96)
    const first = frameAt(spec.from)
    const count = Math.max(1, Math.ceil((spec.to - spec.from) * fps))
    const data = new Float32Array(count * SCENE_VALUES)
    const meter = new SceneMeter(w, h)
    const n = await decodeFrames(job, fps, first, count, { w, h, bytes: 3, pix: 'rgb24' }, (d, i) => {
      data.set(meter.next(d), i * SCENE_VALUES)
      if (i % 20 === 0) report(i / count)
    }, hooks.signal)
    if (n === 0) throw new Error('No frames could be read from this part of the video')
    return { kind: 'scenes', fps, first, data: data.slice(0, n * SCENE_VALUES) }
  }

  if (spec.kind === 'motion') {
    const { w, h } = fitSize(width, height, 320)
    const first = frameAt(spec.from)
    const count = Math.max(1, Math.ceil((spec.to - spec.from) * fps) + 1)
    const data = new Float32Array(count * 4)
    const cam = new CameraTracker()
    const n = await decodeFrames(job, fps, first, count, { w, h, bytes: 1, pix: 'gray' }, (d, i) => {
      // A copy: the tracker keeps the frame to compare the next one with, and the decoder reuses its buffer.
      const m = cam.next({ w, h, d: d.slice() } satisfies Frame)
      data.set([m.dx / h, m.dy / h, m.rot, Math.log(m.scale)], i * 4)
      if (i % 10 === 0) report(i / count)
    }, hooks.signal)
    if (n === 0) throw new Error('No frames could be read from this part of the video')
    return { kind: 'motion', fps, first, data: data.slice(0, n * 4) }
  }

  const { w, h } = fitSize(width, height, 480)
  const fmt: FrameFormat = { w, h, bytes: 1, pix: 'gray' }
  const at = frameAt(spec.at)
  const last = Math.max(at, frameAt(spec.to))
  const begin = Math.max(0, Math.max(frameAt(spec.from), at - MAX_BACK))
  const total = last - begin + 1
  const box = { x: spec.box.x * w, y: spec.box.y * h, w: spec.box.w * w, h: spec.box.h * h }
  const rows = new Map<number, number[]>()
  const put = (frame: number, s: { x: number; y: number; scale: number; rot: number; score: number }) => rows.set(frame, [s.x / w, s.y / h, s.scale, s.rot, s.score])
  let start: Frame | null = null
  let done = 0
  let tracker: ObjectTracker | null = null
  await decodeFrames(job, fps, at, last - at + 1, fmt, (d, i) => {
    if (!tracker) {
      start = { w, h, d: d.slice() }
      tracker = new ObjectTracker(start, box)
      put(at, { x: box.x + box.w / 2, y: box.y + box.h / 2, scale: 1, rot: 0, score: 1 })
    } else put(at + i, tracker.next({ w, h, d: d.slice() }))
    if (++done % 5 === 0) report(done / total)
  }, hooks.signal)
  if (!start) throw new Error('No frames could be read from this part of the video')
  if (begin < at) {
    const back: Uint8Array[] = []
    await decodeFrames(job, fps, begin, at - begin, fmt, (d) => void back.push(d.slice()), hooks.signal)
    const t = new ObjectTracker(start, box)
    for (let i = back.length - 1; i >= 0; i--) {
      put(begin + i, t.next({ w, h, d: back[i] }))
      if (++done % 5 === 0) report(done / total)
      if (hooks.signal?.aborted) throw new AbortError()
    }
  }
  const frames = [...rows.keys()].sort((a, b) => a - b)
  return { kind: 'track', fps, first: frames[0], data: Float32Array.from(frames.flatMap((f) => rows.get(f)!)) }
}
