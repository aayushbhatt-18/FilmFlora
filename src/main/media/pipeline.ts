import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { AudioVariantSpec, ConformedAudio, ImportedMedia, MediaJobKind, MediaJobUpdate, ProxyPolicy } from '@shared/media'
import { needsProxy } from '@shared/media'
import type { Binaries } from './binaries'
import { generateAudio, generateFilmstrip, generateProxy, generateThumbnail, type AudioResult } from './generate'
import { AbortError } from './process'
import { createVariant, variantFile } from './audioVariant'
import { analyze, type AnalysisJob } from './analysis'
import type { AnalysisResult, AnalysisSpec } from '@shared/analysis'
import { Worker } from 'node:worker_threads'
import type { WaveformInfo } from '@shared/media'

/**
 * Background job pipeline for derived media (thumbnails, filmstrips,
 * waveforms + conformed playback audio, proxies). Pure Node so it can be integration-tested without Electron.
 *
 * Results are cached per source file under <cacheRoot>/<key>/ where the key
 * hashes path + size + mtime, so re-importing an unchanged file is instant and
 * an edited file gets fresh derivatives.
 */

export const CACHE_VERSION = 'v1'

export function cacheKeyFor(media: Pick<ImportedMedia, 'path' | 'size' | 'mtimeMs'>): string {
  return createHash('sha1').update(`${media.path}|${media.size}|${Math.round(media.mtimeMs)}|${CACHE_VERSION}`).digest('hex').slice(0, 24)
}

export const cacheUrl = (key: string, file: string) => `ffmedia://cache/${key}/${file}`

interface Task {
  id: string
  mediaId: string
  kind: MediaJobKind
  controller: AbortController
  run: (signal: AbortSignal) => Promise<void>
}

/** A FIFO work lane with fixed concurrency. */
class Lane {
  private queue: Task[] = []
  private running = new Map<string, Task>()
  constructor(private readonly concurrency: number) {}

  push(task: Task): void {
    this.queue.push(task)
    this.pump()
  }

  cancel(predicate: (t: Task) => boolean): Task[] {
    const dropped = this.queue.filter(predicate)
    this.queue = this.queue.filter((t) => !predicate(t))
    const active = [...this.running.values()].filter(predicate)
    active.forEach((t) => t.controller.abort())
    return [...dropped, ...active]
  }

  has(id: string): boolean {
    return this.running.has(id) || this.queue.some((t) => t.id === id)
  }

  get size(): number {
    return this.queue.length + this.running.size
  }

  private pump(): void {
    while (this.running.size < this.concurrency && this.queue.length > 0) {
      const task = this.queue.shift()!
      this.running.set(task.id, task)
      task
        .run(task.controller.signal)
        .catch(() => undefined) // errors are reported through emit() inside run
        .finally(() => {
          this.running.delete(task.id)
          this.pump()
        })
    }
  }
}

interface Entry {
  media: ImportedMedia
  key: string
  dir: string
}

export interface PipelineOptions {
  binaries: Binaries
  cacheRoot: string
  emit: (update: MediaJobUpdate) => void
  /** Compiled denoise worker script; without it the denoiser runs inline (tests). */
  denoiseWorker?: string
  /** Compiled video analysis worker; without it analysis runs inline (tests). */
  analysisWorker?: string
  onProgress?: (p: { id: string; progress: number }) => void
}

const exists = (p: string) =>
  stat(p).then(
    (s) => s.size > 0,
    () => false
  )

export class MediaPipeline {
  private entries = new Map<string, Entry>()
  /** Thumbnails, filmstrips and waveforms are quick: run two at a time. */
  private light = new Lane(2)
  /** Proxies are CPU-heavy transcodes: one at a time. */
  private heavy = new Lane(1)

  constructor(private readonly opts: PipelineOptions) {}

  get cacheRoot(): string {
    return resolve(this.opts.cacheRoot)
  }

  register(media: ImportedMedia): Entry {
    const key = cacheKeyFor(media)
    const entry = { media, key, dir: join(this.cacheRoot, key) }
    this.entries.set(media.id, entry)
    return entry
  }

  get(mediaId: string): ImportedMedia | undefined {
    return this.entries.get(mediaId)?.media
  }

  /** Absolute path of an original media file, for the ffmedia://media/<id> protocol route. */
  sourcePath(mediaId: string): string | undefined {
    return this.entries.get(mediaId)?.media.path
  }

  /** Resolves ffmedia://cache/<key>/<file> safely inside the cache root (no path traversal). */
  resolveCacheFile(relative: string): string | undefined {
    const full = resolve(this.cacheRoot, relative)
    return full.startsWith(this.cacheRoot + sep) ? full : undefined
  }

  /** Queues every derivative an imported file needs. */
  start(mediaId: string, policy: ProxyPolicy): void {
    const entry = this.entries.get(mediaId)
    if (!entry) return
    const { probe } = entry.media
    if (probe.type === 'image') {
      if (probe.videoCodec !== 'svg') this.enqueue(entry, 'thumbnail')
      return
    }
    if (probe.type === 'video') {
      this.enqueue(entry, 'thumbnail')
      this.enqueue(entry, 'filmstrip')
    }
    if (probe.hasAudio) this.enqueue(entry, 'waveform')
    if (needsProxy(probe, policy)) this.enqueue(entry, 'proxy')
  }

  createProxy(mediaId: string): void {
    const entry = this.entries.get(mediaId)
    if (entry && entry.media.probe.type === 'video') this.enqueue(entry, 'proxy')
  }

  cancelProxy(mediaId: string): void {
    this.cancelWhere((t) => t.mediaId === mediaId && t.kind === 'proxy')
  }

  async deleteProxy(mediaId: string): Promise<void> {
    this.cancelProxy(mediaId)
    const entry = this.entries.get(mediaId)
    if (!entry) return
    await rm(join(entry.dir, 'proxy.mp4'), { force: true })
    await rm(join(entry.dir, 'proxy.json'), { force: true })
    this.opts.emit({ mediaId, kind: 'proxy', status: 'canceled' })
  }

  private variants = new Map<string, { mediaId: string; promise: Promise<ConformedAudio>; abort: AbortController }>()
  private variantSlots = 2
  private variantQueue: (() => void)[] = []

  /** Makes (or finds in the cache) a denoised / pitch-shifted copy of a file's audio. */
  audioVariant(mediaId: string, spec: AudioVariantSpec): Promise<ConformedAudio> {
    const entry = this.entries.get(mediaId)
    if (!entry) return Promise.reject(new Error('This media is no longer in the project'))
    const id = `${entry.key}/${variantFile(spec)}`
    const running = this.variants.get(id)
    if (running) return running.promise
    const abort = new AbortController()
    const work = async (): Promise<ConformedAudio> => {
      if (this.variantSlots === 0) await new Promise<void>((r) => this.variantQueue.push(r))
      else this.variantSlots--
      try {
        if (abort.signal.aborted) throw new AbortError()
        const source = await readJson<AudioResult>(join(entry.dir, 'audio.json'))
        if (!source) throw new Error('The audio of this file has not been prepared yet')
        return await createVariant({ ffmpeg: this.opts.binaries.ffmpeg, dir: entry.dir, source, spec, worker: this.opts.denoiseWorker, url: (f) => cacheUrl(entry.key, f), signal: abort.signal })
      } finally {
        const next = this.variantQueue.shift()
        if (next) next()
        else this.variantSlots++
      }
    }
    const promise = work().finally(() => this.variants.delete(id))
    this.variants.set(id, { mediaId, promise, abort })
    return promise
  }

  private analyses = new Map<string, { mediaId: string; abort: AbortController }>()
  private analysisTail: Promise<unknown> = Promise.resolve()

  /** Runs a video analysis, one at a time. Camera motion results are cached with the file. */
  analyze(mediaId: string, spec: AnalysisSpec, taskId: string): Promise<AnalysisResult> {
    const entry = this.entries.get(mediaId)
    if (!entry || entry.media.probe.type !== 'video') return Promise.reject(new Error('This video is no longer in the project'))
    const abort = new AbortController()
    this.analyses.set(taskId, { mediaId, abort })
    const work = async (): Promise<AnalysisResult> => {
      if (abort.signal.aborted) throw new AbortError()
      const cache = spec.kind === 'motion' ? join(entry.dir, `motion-${Math.round(spec.from * 1000)}-${Math.round(spec.to * 1000)}.bin`) : null
      if (cache) {
        const hit = await readFile(cache).catch(() => null)
        if (hit && hit.length > 8) {
          const v = new Float32Array(hit.buffer.slice(hit.byteOffset, hit.byteOffset + hit.length))
          return { kind: 'motion', fps: entry.media.probe.fps || 30, first: v[0], data: v.slice(1) }
        }
      }
      const job: AnalysisJob = { ffmpeg: this.opts.binaries.ffmpeg, file: entry.media.path, probe: entry.media.probe, spec }
      const result = await this.runAnalysis(job, abort.signal, (progress) => this.opts.onProgress?.({ id: taskId, progress }))
      if (cache) {
        await mkdir(entry.dir, { recursive: true })
        await writeFile(cache, Buffer.from(Float32Array.from([result.first, ...result.data]).buffer)).catch(() => undefined)
      }
      return result
    }
    const promise = this.analysisTail.then(work).finally(() => this.analyses.delete(taskId))
    this.analysisTail = promise.catch(() => undefined)
    return promise
  }

  cancelAnalysis(taskId: string): void {
    this.analyses.get(taskId)?.abort.abort()
  }

  private runAnalysis(job: AnalysisJob, signal: AbortSignal, onProgress: (p: number) => void): Promise<AnalysisResult> {
    const path = this.opts.analysisWorker
    if (!path) return analyze(job, { signal, onProgress })
    return new Promise((resolve, reject) => {
      const worker = new Worker(path, { workerData: job })
      const stop = () => {
        // Lets the worker kill its decoder; the thread itself is ended if it doesn't react.
        worker.postMessage('cancel')
        setTimeout(() => void worker.terminate(), 1500).unref()
        reject(new AbortError())
      }
      signal.addEventListener('abort', stop, { once: true })
      const done = (fn: () => void) => {
        signal.removeEventListener('abort', stop)
        fn()
      }
      worker.on('message', (m: { progress?: number; result?: AnalysisResult; error?: string }) => {
        if (m.progress !== undefined) onProgress(m.progress)
        else done(() => (m.result ? resolve(m.result) : reject(new Error(m.error ?? 'The analysis failed'))))
      })
      worker.once('error', (e) => done(() => reject(e)))
      worker.once('exit', () => done(() => reject(new Error('The analysis stopped unexpectedly'))))
    })
  }

  /** Stores the mixed sound of a compound clip under its media id, so clips can use it like a file's sound. */
  async setCompoundAudio(mediaId: string, pcm: string, format: readonly string[]): Promise<{ audio: ConformedAudio; waveform: WaveformInfo }> {
    // Every version gets its own folder: a playing clip may still be reading the old one.
    const key = createHash('sha1').update(`${mediaId}|${Date.now()}|${CACHE_VERSION}`).digest('hex').slice(0, 24)
    const dir = join(this.cacheRoot, key)
    await mkdir(dir, { recursive: true })
    const meta = await generateAudio(this.opts.binaries.ffmpeg, pcm, join(dir, 'peaks.bin'), join(dir, 'audio.pcm'), 2, undefined, format)
    await writeFile(join(dir, 'audio.json'), JSON.stringify(meta))
    const old = this.entries.get(mediaId)
    this.entries.set(mediaId, { key, dir, media: { id: mediaId, path: '', name: 'Compound clip', size: 0, mtimeMs: 0, probe: { type: 'audio', duration: meta.frames / meta.sampleRate, hasVideo: false, hasAudio: true, container: 'compound' } } })
    if (old && !old.media.path) setTimeout(() => void rm(old.dir, { recursive: true, force: true }).catch(() => undefined), 30_000).unref()
    return {
      audio: { url: cacheUrl(key, 'audio.pcm'), sampleRate: meta.sampleRate, channels: meta.channels, frames: meta.frames },
      waveform: { url: cacheUrl(key, 'peaks.bin'), peaksPerSecond: meta.peaksPerSecond }
    }
  }

  remove(mediaIds: string[]): void {
    const ids = new Set(mediaIds)
    for (const a of this.analyses.values()) if (ids.has(a.mediaId)) a.abort.abort()
    this.cancelWhere((t) => ids.has(t.mediaId))
    for (const v of this.variants.values()) if (ids.has(v.mediaId)) v.abort.abort()
    ids.forEach((id) => this.entries.delete(id))
  }

  dispose(): void {
    this.cancelWhere(() => true)
    for (const v of this.variants.values()) v.abort.abort()
    for (const a of this.analyses.values()) a.abort.abort()
    this.entries.clear()
  }

  /** Size of the cache folder in bytes. */
  async cacheBytes(): Promise<number> {
    const files = await readdir(this.cacheRoot, { recursive: true, withFileTypes: true }).catch(() => [])
    const sizes = await Promise.all(files.filter((f) => f.isFile()).map((f) => stat(join(f.parentPath, f.name)).then((s) => s.size, () => 0)))
    return sizes.reduce((a, b) => a + b, 0)
  }

  /** Deletes cached files of media that is not in the open project. Only folders this app made are touched. */
  async clearCache(): Promise<void> {
    const used = new Set([...this.entries.values()].map((e) => e.key))
    const dirs = await readdir(this.cacheRoot, { withFileTypes: true }).catch(() => [])
    for (const d of dirs) if (d.isDirectory() && /^[0-9a-f]{24}$/.test(d.name) && !used.has(d.name)) await rm(join(this.cacheRoot, d.name), { recursive: true, force: true }).catch(() => undefined)
  }

  /** Number of queued + running jobs (for tests and the UI). */
  get pending(): number {
    return this.light.size + this.heavy.size
  }

  private cancelWhere(predicate: (t: Task) => boolean): void {
    for (const t of [...this.light.cancel(predicate), ...this.heavy.cancel(predicate)]) {
      this.opts.emit({ mediaId: t.mediaId, kind: t.kind, status: 'canceled' })
    }
  }

  private enqueue(entry: Entry, kind: MediaJobKind): void {
    const id = `${entry.media.id}:${kind}`
    const lane = kind === 'proxy' ? this.heavy : this.light
    if (lane.has(id)) return
    const mediaId = entry.media.id
    this.opts.emit({ mediaId, kind, status: 'queued' })
    lane.push({
      id,
      mediaId,
      kind,
      controller: new AbortController(),
      run: async (signal) => {
        this.opts.emit({ mediaId, kind, status: 'running', progress: 0 })
        try {
          await mkdir(entry.dir, { recursive: true })
          const update = await this.runJob(entry, kind, signal)
          this.opts.emit({ mediaId, kind, status: 'done', ...update })
        } catch (err) {
          if (err instanceof AbortError || signal.aborted) return // 'canceled' already emitted
          this.opts.emit({ mediaId, kind, status: 'failed', error: friendlyJobError(kind, err) })
        }
      }
    })
  }

  private async runJob(entry: Entry, kind: MediaJobKind, signal: AbortSignal): Promise<Partial<MediaJobUpdate>> {
    const { ffmpeg } = this.opts.binaries
    const { media, key, dir } = entry
    const { probe } = media
    switch (kind) {
      case 'thumbnail': {
        const file = probe.type === 'image' ? 'thumb.png' : 'thumb.jpg'
        const out = join(dir, file)
        if (!(await exists(out))) await generateThumbnail(ffmpeg, media.path, out, probe, signal)
        return { url: cacheUrl(key, file) }
      }
      case 'filmstrip': {
        const out = join(dir, 'strip.jpg')
        const metaPath = join(dir, 'strip.json')
        let meta = (await exists(out)) ? await readJson<{ frames: number; tileWidth: number; tileHeight: number }>(metaPath) : undefined
        if (!meta) {
          meta = await generateFilmstrip(ffmpeg, media.path, out, probe, signal)
          await writeFile(metaPath, JSON.stringify(meta))
        }
        return { filmstrip: { url: cacheUrl(key, 'strip.jpg'), ...meta } }
      }
      case 'waveform': {
        // Waveform peaks and the conformed playback audio come from one decode.
        const peaks = join(dir, 'peaks.bin')
        const pcm = join(dir, 'audio.pcm')
        const metaPath = join(dir, 'audio.json')
        let meta = (await exists(peaks)) && (await exists(pcm)) ? await readJson<AudioResult>(metaPath) : undefined
        if (!meta) {
          meta = await generateAudio(ffmpeg, media.path, peaks, pcm, probe.channels, signal)
          await writeFile(metaPath, JSON.stringify(meta))
        }
        return {
          waveform: { url: cacheUrl(key, 'peaks.bin'), peaksPerSecond: meta.peaksPerSecond },
          audio: { url: cacheUrl(key, 'audio.pcm'), sampleRate: meta.sampleRate, channels: meta.channels, frames: meta.frames }
        }
      }
      case 'proxy': {
        const out = join(dir, 'proxy.mp4')
        const metaPath = join(dir, 'proxy.json')
        let meta = (await exists(out)) ? await readJson<{ width: number; height: number }>(metaPath) : undefined
        if (!meta) {
          let last = 0
          meta = await generateProxy(ffmpeg, media.path, out, probe, {
            signal,
            onProgress: (p) => {
              // Throttle IPC traffic to whole-percent steps.
              if (p - last >= 0.01 || p === 1) {
                last = p
                this.opts.emit({ mediaId: media.id, kind: 'proxy', status: 'running', progress: p })
              }
            }
          })
          await writeFile(metaPath, JSON.stringify(meta))
        }
        return { url: cacheUrl(key, 'proxy.mp4'), progress: 1, width: meta.width, height: meta.height }
      }
    }
  }
}

async function readJson<T>(path: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T
  } catch {
    return undefined
  }
}

function friendlyJobError(kind: MediaJobKind, err: unknown): string {
  const what = { thumbnail: 'thumbnail', filmstrip: 'preview strip', waveform: 'waveform and playback audio', proxy: 'proxy' }[kind]
  const e = err as NodeJS.ErrnoException
  if (e?.code === 'ENOSPC') return `Not enough disk space to create the ${what}.`
  if (e?.code === 'ENOENT') return `The source file is missing, so the ${what} could not be created.`
  if (e?.code === 'EACCES' || e?.code === 'EPERM') return `Permission denied while creating the ${what}.`
  return `Couldn't create the ${what}: ${err instanceof Error ? err.message : String(err)}`
}
