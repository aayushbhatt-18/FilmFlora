import { createHash } from 'node:crypto'
import { mkdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { app, net } from 'electron'
import { MODELS, SPEECH_LANGUAGES, type CutPoint, type MaskPicture, type MatteInfo, type MatteSpec, type ModelId, type ModelState, type SubjectResult, type Transcript, type TranscribeOptions, type Voice } from '@shared/ai'
import { pipelineOf, reportProgress, validId } from '../media'
import { resolveBinaries } from '../media/binaries'
import { cacheKeyFor } from '../media/pipeline'
import { run } from '../media/process'
import { dropMix, MIX_FORMAT, takeMix } from '../mixfile'
import { AiHost } from './host'
import { ModelStore } from './models'
import { listVoices, speakToFile } from './tts'
import type { SamModel, VisionSource } from './vision'

/** IPC-facing side of the AI tools: checks requests, finds models, runs the work in the AI process. */

let store: ModelStore | null = null
let host: AiHost | null = null
const tasks = new Map<string, AbortController>()

const models = (): ModelStore => (store ??= new ModelStore(join(app.getPath('userData'), 'Models'), (url, init) => net.fetch(url, init)))
function worker(): AiHost {
  if (!host) {
    const h = (host = new AiHost(join(__dirname, 'aiWorker.js')))
    app.on('will-quit', () => h.stop())
  }
  return host
}

/** Runs work that the user can watch and cancel under `taskId`. */
async function asTask<T>(taskId: unknown, fn: (o: { signal: AbortSignal; onProgress: (p: number) => void }) => Promise<T>): Promise<T> {
  if (typeof taskId !== 'string' || taskId.length > 80) throw new Error('Invalid request')
  const abort = new AbortController()
  tasks.set(taskId, abort)
  try {
    return await fn({ signal: abort.signal, onProgress: (progress) => reportProgress({ id: taskId, progress }) })
  } finally {
    tasks.delete(taskId)
  }
}
export const cancelAiTask = (taskId: unknown): void => tasks.get(taskId as string)?.abort()

function modelId(id: unknown): ModelId {
  if (!MODELS.some((m) => m.id === id)) throw new Error('Unknown model')
  return id as ModelId
}
export const listModels = (): Promise<ModelState[]> => models().list()
export const downloadModel = (id: unknown, taskId: unknown): Promise<void> => asTask(taskId, (o) => models().download(modelId(id), o))
export async function removeModel(id: unknown): Promise<void> {
  worker().stop() // it may have the file open
  await models().remove(modelId(id))
}

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi
const DAY = 86400

export async function transcribeMix(mixId: unknown, options: unknown, taskId: unknown): Promise<Transcript> {
  const o = options as Partial<TranscribeOptions> | null
  if (!o || !String(o.model).startsWith('speech-') || !SPEECH_LANGUAGES.some(([c]) => c === o.language)) {
    await dropMix(mixId)
    throw new Error('Invalid caption request')
  }
  const options_ = { model: o.model!, language: o.language!, translate: o.translate === true }
  const mix = await takeMix(mixId)
  const out = `${mix.path}.16k`
  try {
    return await asTask(taskId, async (t) => {
      const [model] = await models().paths(modelId(o.model))
      return worker().run({ type: 'transcribe', ffmpeg: resolveBinaries().ffmpeg, pcm: mix.path, format: MIX_FORMAT, out, model, options: options_ }, t)
    })
  } finally {
    await mix.dispose()
    await rm(out, { force: true }).catch(() => undefined)
  }
}

function videoSource(mediaId: unknown): { source: VisionSource; key: string } {
  const media = validId(mediaId) ? pipelineOf().get(mediaId) : undefined
  if (!media || media.probe.type !== 'video') throw new Error('This video is no longer in the project')
  return { source: { ffmpeg: resolveBinaries().ffmpeg, file: media.path, probe: media.probe }, key: cacheKeyFor(media) }
}

function checkPoints(v: unknown): CutPoint[] {
  if (!Array.isArray(v) || v.length === 0 || v.length > 64 || !v.every((p) => p && num(p.x, 0, 1) && num(p.y, 0, 1))) throw new Error('Invalid cutout request')
  return v.map((p) => ({ x: p.x, y: p.y, keep: p.keep === true }))
}

function checkMatte(spec: unknown): MatteSpec {
  const s = spec as { kind?: unknown; from?: unknown; to?: unknown; at?: unknown; points?: unknown } | null
  if (s && num(s.from, 0, DAY) && num(s.to, s.from, DAY)) {
    if (s.kind === 'portrait') return { kind: 'portrait', from: s.from, to: s.to }
    if (s.kind === 'object' && num(s.at, 0, DAY)) return { kind: 'object', from: s.from, to: s.to, at: s.at, points: checkPoints(s.points) }
  }
  throw new Error('Invalid cutout request')
}

async function samPaths(): Promise<SamModel> {
  const [encoder, decoder] = await models().paths('object')
  return { encoder, decoder }
}

/** Makes (or finds in the cache) the masks of a part of a video. */
export async function matte(mediaId: unknown, request: unknown, taskId: unknown): Promise<MatteInfo> {
  const { source, key } = videoSource(mediaId)
  const spec = checkMatte(request)
  const id = createHash('sha1').update(`matte1|${key}|${JSON.stringify(spec)}`).digest('hex').slice(0, 24)
  const dir = join(pipelineOf().cacheRoot, id)
  const info: MatteInfo = { index: `ffmedia://cache/${id}/index.bin`, data: `ffmedia://cache/${id}/matte.bin` }
  if (await stat(join(dir, 'index.bin')).then(() => true, () => false)) return info
  await asTask(taskId, async (t) => {
    const m = spec.kind === 'portrait' ? { portrait: (await models().paths('portrait'))[0] } : { object: await samPaths() }
    await mkdir(dir, { recursive: true })
    await worker().run({ type: 'matte', source, spec, models: m, dir }, t)
  }).catch(async (err) => {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined)
    throw err
  })
  return info
}

export async function maskAt(mediaId: unknown, at: unknown, points: unknown): Promise<MaskPicture> {
  const { source } = videoSource(mediaId)
  if (!num(at, 0, DAY)) throw new Error('Invalid cutout request')
  return worker().run({ type: 'mask', source, model: await samPaths(), at, points: checkPoints(points) })
}

export async function subjects(mediaId: unknown, from: unknown, to: unknown, taskId: unknown): Promise<SubjectResult> {
  const { source } = videoSource(mediaId)
  if (!num(from, 0, DAY) || !num(to, from, DAY)) throw new Error('Invalid request')
  return asTask(taskId, async (t) => {
    const [model] = await models().paths('subject')
    return worker().run({ type: 'subjects', source, model, from, to, rate: 5 }, t)
  })
}

export const voices = (): Promise<Voice[]> => listVoices()

const exists = (p: string) => stat(p).then(() => true, () => false)

/** Speaks text into a sound file of the library folder and returns its path. */
export async function speak(text: unknown, voice: unknown, rate: unknown): Promise<string> {
  if (typeof text !== 'string' || !text.trim() || text.length > 20000 || typeof voice !== 'string' || !num(rate, 0.5, 2)) throw new Error('Invalid speech request')
  const raw = join(tmpdir(), `filmflora-speech-${process.pid}-${Date.now()}.wav`)
  try {
    await speakToFile(text.trim(), voice, rate, raw)
    const dir = join(app.getPath('userData'), 'Library', 'Voiceovers')
    await mkdir(dir, { recursive: true })
    const words = text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().slice(0, 32).trim()
    const base = words || 'Voiceover'
    let out = join(dir, `${base}.wav`)
    for (let n = 2; await exists(out); n++) out = join(dir, `${base} (${n}).wav`)
    await run(resolveBinaries().ffmpeg, ['-v', 'error', '-nostdin', '-y', '-i', raw, '-ar', '48000', out])
    return out
  } finally {
    await rm(raw, { force: true })
  }
}
