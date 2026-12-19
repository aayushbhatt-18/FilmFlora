import { exportPixels, exportSize, formatInfo, type ExportFinished, type ExportSettings } from '@shared/export'
import type { Clip, MediaAsset, Sequence } from '@shared/project'
import { clipEnd } from '@engine/timeline'
import { Canvas2DRenderer } from '@renderer/components/preview/compositor2d'
import { GLCompositor } from '@renderer/components/preview/gl/glCompositor'
import { nextTurn } from '@renderer/components/preview/gl/readback'
import type { FrameOptions } from '@renderer/components/preview/layers'
import { loadImage } from '@renderer/lib/media'
import { cutKind, matteReady } from '@renderer/lib/playback/mattes'
import { mixToFile } from '@renderer/lib/playback/mixdown'
import { stabilizationReady } from '@renderer/lib/playback/stabilizer'
import { ExportFrames } from './frames'

/**
 * Renders a timeline to a file: the preview's own compositor draws every
 * frame at full size from exact source frames, and FFmpeg encodes them.
 */

export interface ExportJob {
  name: string
  /** Null makes a temporary preview file. */
  folder: string | null
  settings: ExportSettings
  /** The timeline and media as they were when the export was started. */
  seq: Sequence
  media: MediaAsset[]
  from: number
  to: number
}

export interface ExportHooks {
  signal: AbortSignal
  /** 0..1 of the whole job, and frames per second while rendering. */
  onProgress: (p: number, speed?: number) => void
  onStage: (text: string) => void
  onEncoder?: (name: string) => void
}

/** Share of the progress bar taken by the sound. */
const SOUND = 0.06

/** Pictures and analyses that have to exist before the first frame is drawn. */
async function prepare(seq: Sequence, media: Map<string, MediaAsset>, from: number, to: number, seen = new Set<string>()): Promise<void> {
  const hidden = new Set(seq.tracks.filter((t) => t.kind !== 'video' || t.hidden).map((t) => t.id))
  const used = (c: Clip) => !hidden.has(c.trackId) && c.start < to && clipEnd(c) > from
  for (const c of seq.clips.filter(used)) {
    const a = c.mediaId ? media.get(c.mediaId) : undefined
    if (!a) continue
    if (a.compound) {
      if (!seen.has(a.id)) await prepare(a.compound, media, 0, Infinity, seen.add(a.id))
      continue
    }
    if (a.type === 'image' && a.url && !(await loadImage(a.url))) throw new Error(`The picture "${a.name}" could not be read`)
    if (c.kind !== 'video' || !a.url) continue
    try {
      await stabilizationReady(c, a)
      if (cutKind(c)) await matteReady(c, a, c.sourceIn)
    } catch (err) {
      throw new Error(`"${c.name}" could not be prepared: ${(err as Error).message}`)
    }
  }
}

const aborted = () => new DOMException('Canceled', 'AbortError')

export async function runExport(job: ExportJob, h: ExportHooks): Promise<ExportFinished> {
  const { settings, media, from, to } = job
  const info = formatInfo(settings.format)
  const check = () => {
    if (h.signal.aborted) throw aborted()
  }
  // Slow motion fills in frames for the exported frame rate, not the project's.
  const seq: Sequence = { ...job.seq, fps: settings.fps }
  const { out, picture } = exportSize(seq.resolution, settings.size)
  const frames = info.video ? Math.max(1, Math.round((to - from) * settings.fps)) : 0

  if (info.video) {
    h.onStage('Preparing')
    await Promise.all([document.fonts.ready, prepare(seq, new Map(media.map((m) => [m.id, m])), from, to)])
  }
  check()
  let mixId: string | null = null
  if (info.audio) {
    h.onStage('Mixing sound')
    mixId = await mixToFile({ seq: job.seq, media, from, to, signal: h.signal, onProgress: (p) => h.onProgress(p * (info.video ? SOUND : 0.9)) })
    if (!mixId && !info.video) throw new Error('There is no sound to export')
  }
  if (h.signal.aborted) {
    if (mixId) await window.filmflora.mix.cancel(mixId)
    throw aborted()
  }
  const session = await window.filmflora.export.begin({ name: job.name, folder: job.folder, settings, out, picture, frames, seconds: to - from, mixId })
  h.onEncoder?.(session.encoder)
  try {
    if (info.video) {
      h.onStage('Rendering')
      await renderFrames(job, seq, picture, frames, session.id, h, info.audio ? SOUND : 0)
    }
    check()
    h.onStage('Finishing')
    return await window.filmflora.export.finish(session.id)
  } catch (err) {
    await window.filmflora.export.cancel(session.id)
    throw err
  }
}

async function renderFrames(job: ExportJob, seq: Sequence, picture: { width: number; height: number }, frames: number, id: string, h: ExportHooks, base: number): Promise<void> {
  const { width, height } = picture
  const pixels = exportPixels(job.settings)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 16
  let gl: GLCompositor | null = null
  try {
    gl = new GLCompositor(canvas)
  } catch {
    // Without WebGL2 the preview's CPU renderer draws the frames.
  }
  const cpu = gl ? null : new Canvas2DRenderer(canvas)
  const opts: FrameOptions = { media: job.media, useProxies: false, still: true }
  const source = new ExportFrames(opts, width / seq.resolution.width)
  opts.frames = source
  const draw = (t: number): (() => Promise<ArrayBuffer>) => {
    if (gl) return gl.beginFrame(seq, t, opts, width, height, pixels)
    const d = cpu!.capture(seq, t, opts, width, height).getContext('2d')!.getImageData(0, 0, width, height).data
    return async () => (pixels === 'rgba' ? d.slice().buffer : toI420(d, width, height))
  }
  const reads: (() => Promise<ArrayBuffer>)[] = []
  const sending: Promise<void>[] = []
  const send = async () => {
    sending.push(window.filmflora.export.frame(id, await reads.shift()!()))
    // A rejection is thrown below, when its turn comes.
    sending[sending.length - 1].catch(() => undefined)
    if (sending.length > 2) await sending.shift()
  }
  const times: number[] = []
  // A hair past the frame's start, so clips begin exactly on their first frame in spite of rounding.
  const timeOf = (i: number) => job.from + i / job.settings.fps + 1e-7
  try {
    for (let i = 0; i < frames; i++) {
      if (h.signal.aborted) throw aborted()
      const t = timeOf(i)
      await source.prepare(seq, t)
      for (let k = 1; k <= 3 && i + k < frames; k++) source.prefetch(seq, timeOf(i + k))
      let read = draw(t)
      for (let tries = 0; tries < 3 && (await source.repair(seq)); tries++) {
        await read()
        read = draw(t)
      }
      reads.push(read)
      if (reads.length > 2) await send()
      // Let the editor breathe: it stays usable while exporting.
      await nextTurn()
      const now = performance.now()
      times.push(now)
      if (times.length > 60) times.shift()
      if (i % 5 === 0) h.onProgress(base + (1 - base) * 0.98 * ((i + 1) / frames), times.length > 10 ? ((times.length - 1) * 1000) / (now - times[0]) : undefined)
    }
    while (reads.length) await send()
    await Promise.all(sending)
  } finally {
    source.close()
    gl?.dispose()
    cpu?.dispose()
  }
}

/** The same conversion as the GPU's, for the CPU renderer. */
function toI420(d: Uint8ClampedArray, w: number, h: number): ArrayBuffer {
  const out = new Uint8Array((w * h * 3) / 2)
  const n = w * h
  for (let i = 0; i < n; i++) out[i] = 16.5 + (219 / 255) * (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2])
  const cw = w / 2
  for (let y = 0; y < h / 2; y++) {
    for (let x = 0; x < cw; x++) {
      let r = 0
      let g = 0
      let b = 0
      for (const j of [0, 1]) for (const i of [0, 1]) {
        const k = ((y * 2 + j) * w + x * 2 + i) * 4
        r += d[k] / 4
        g += d[k + 1] / 4
        b += d[k + 2] / 4
      }
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
      out[n + y * cw + x] = 128.5 + ((224 / 255) * (b - l)) / 1.8556
      out[n + n / 4 + y * cw + x] = 128.5 + ((224 / 255) * (r - l)) / 1.5748
    }
  }
  return out.buffer
}
