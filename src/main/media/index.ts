import { app, BrowserWindow, dialog, shell } from 'electron'
import { basename, dirname, join, resolve } from 'node:path'
import type { AudioVariantSpec, BinaryInfo, ConformedAudio, FfmpegInfo, ImportOptions, MediaJobUpdate, ProxyPolicy } from '@shared/media'
import { IMAGE_EXTENSIONS, AUDIO_EXTENSIONS, VIDEO_EXTENSIONS } from '@shared/media'
import type { CacheInfo, RestoreResult } from '@shared/media'
import type { MediaRef } from '@shared/projectFile'
import { cacheDir, changeSettings, defaultCacheDir, settings, usableFolder } from '../settings'
import { binariesExist, resolveBinaries } from './binaries'
import { importPaths, restorePaths, walkFolder } from './importer'
import { MediaPipeline } from './pipeline'
import { killAllProcesses, run } from './process'
import { handleMediaProtocol } from './protocol'
import { dropAllMixes, MIX_FORMAT, takeMix } from '../mixfile'
import type { AnalysisResult, AnalysisSpec, TaskProgress } from '@shared/analysis'

/** Electron glue for the media pipeline: dialogs, IPC-facing operations, job events. */

const MAX_IMPORT_PATHS = 5000
const POLICIES: ProxyPolicy[] = ['off', 'above-720p', 'above-1080p', 'above-4k']

let pipeline: MediaPipeline | null = null

function broadcast(update: MediaJobUpdate): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) win.webContents.send('media:job', update)
  }
}

export function reportProgress(p: TaskProgress): void {
  for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('task:progress', p)
}

export function initMedia(): MediaPipeline {
  pipeline = new MediaPipeline({
    binaries: resolveBinaries(),
    cacheRoot: cacheDir(),
    emit: broadcast,
    denoiseWorker: join(__dirname, 'denoiseWorker.js'),
    analysisWorker: join(__dirname, 'analysisWorker.js'),
    onProgress: reportProgress
  })
  handleMediaProtocol(pipeline)
  app.on('will-quit', () => {
    pipeline?.dispose()
    void dropAllMixes()
    killAllProcesses()
  })
  return pipeline
}

export const pipelineOf = (): MediaPipeline => requirePipeline()
function requirePipeline(): MediaPipeline {
  if (!pipeline) throw new Error('Media pipeline is not ready')
  return pipeline
}

export async function pickMedia(win: BrowserWindow | null, kind: 'files' | 'folder') {
  if (kind === 'folder') {
    const opts: Electron.OpenDialogOptions = { title: 'Import Media Folder', properties: ['openDirectory'] }
    const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || res.filePaths.length === 0) return { paths: [] }
    const folder = res.filePaths[0]
    const { paths, skipped } = await walkFolder(folder)
    return { paths, folderName: basename(folder), skipped }
  }
  const opts: Electron.OpenDialogOptions = {
    title: 'Import Media',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'All Media', extensions: [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...IMAGE_EXTENSIONS] },
      { name: 'Video', extensions: [...VIDEO_EXTENSIONS] },
      { name: 'Audio', extensions: [...AUDIO_EXTENSIONS] },
      { name: 'Images', extensions: [...IMAGE_EXTENSIONS] }
    ]
  }
  const res = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return { paths: res.canceled ? [] : res.filePaths }
}

export async function importMedia(paths: unknown, options: unknown) {
  if (!Array.isArray(paths) || paths.length > MAX_IMPORT_PATHS || !paths.every((p) => typeof p === 'string' && p.length > 0 && p.length < 32768)) {
    throw new Error('Invalid import request')
  }
  const policy = (options as ImportOptions | undefined)?.proxyPolicy
  const proxyPolicy: ProxyPolicy = POLICIES.includes(policy as ProxyPolicy) ? (policy as ProxyPolicy) : 'above-1080p'
  const p = requirePipeline()
  const result = await importPaths(resolveBinaries().ffprobe, paths as string[])
  for (const media of result.imported) p.register(media)
  // Return first so the renderer adds the assets, then let jobs start reporting.
  setImmediate(() => result.imported.forEach((m) => p.start(m.id, proxyPolicy)))
  return result
}

/** Registers an opened project's media again under the ids the project uses. */
export async function restoreMedia(refs: unknown, projectPath: unknown, options: unknown): Promise<RestoreResult> {
  if (!Array.isArray(refs) || refs.length > 50_000) throw new Error('Invalid project media')
  const valid = refs.filter((r): r is MediaRef => validId(r?.id) && typeof r.path === 'string' && r.path.length > 0 && (r.relative === undefined || typeof r.relative === 'string'))
  const policy = (options as ImportOptions | undefined)?.proxyPolicy
  const result = await restorePaths(resolveBinaries().ffprobe, valid, typeof projectPath === 'string' ? dirname(projectPath) : null)
  const p = requirePipeline()
  for (const m of result.imported) p.register(m)
  setImmediate(() => result.imported.forEach((m) => p.start(m.id, POLICIES.includes(policy as ProxyPolicy) ? (policy as ProxyPolicy) : 'above-1080p')))
  return result
}

export async function cacheInfo(): Promise<CacheInfo> {
  const p = requirePipeline()
  const chosen = settings().cacheDir
  return { path: p.cacheRoot, bytes: await p.cacheBytes(), next: chosen && usableFolder(chosen) ? resolve(chosen) : defaultCacheDir() }
}
export async function clearCache(): Promise<CacheInfo> {
  await requirePipeline().clearCache()
  return cacheInfo()
}
/** `reset` goes back to the standard folder. The change applies at the next start. */
export async function chooseCacheDir(win: BrowserWindow | null, reset: unknown): Promise<CacheInfo> {
  if (reset === true) changeSettings({ cacheDir: undefined })
  else {
    const opts: Electron.OpenDialogOptions = { title: 'Cache Folder', properties: ['openDirectory', 'createDirectory'] }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (!r.canceled && r.filePaths[0]) {
      const dir = join(r.filePaths[0], 'FilmFlora Cache')
      if (!usableFolder(dir)) throw new Error('FilmFlora cannot write to that folder')
      changeSettings({ cacheDir: dir })
    }
  }
  return cacheInfo()
}

export const validId = (id: unknown): id is string => typeof id === 'string' && /^media_[a-f0-9-]{36}$/.test(id)

export function createProxy(id: unknown): void {
  if (validId(id)) requirePipeline().createProxy(id)
}

export async function deleteProxy(id: unknown): Promise<void> {
  if (validId(id)) await requirePipeline().deleteProxy(id)
}

export function removeMedia(ids: unknown): void {
  if (Array.isArray(ids)) requirePipeline().remove(ids.filter(validId))
}

export async function audioVariant(id: unknown, spec: unknown): Promise<ConformedAudio> {
  const s = spec as Partial<AudioVariantSpec> | null
  const inRange = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi
  if (!validId(id) || !s || !inRange(s.pitch, -48, 48) || !inRange(s.denoise, 0, 100)) throw new Error('Invalid audio request')
  return requirePipeline().audioVariant(id, { pitch: s.pitch, denoise: s.denoise })
}

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi
const DAY = 86400

function checkSpec(spec: unknown): AnalysisSpec {
  const s = spec as Partial<AnalysisSpec> | null
  if (s && num(s.from, 0, DAY) && num(s.to, s.from, DAY)) {
    if (s.kind === 'scenes') return { kind: 'scenes', from: s.from, to: s.to }
    if (s.kind === 'motion') return { kind: 'motion', from: s.from, to: s.to }
    const b = s.kind === 'track' ? s.box : undefined
    if (s.kind === 'track' && num(s.at, s.from, s.to) && b && num(b.x, -1, 1) && num(b.y, -1, 1) && num(b.w, 0.005, 1) && num(b.h, 0.005, 1)) {
      return { kind: 'track', from: s.from, at: s.at, to: s.to, box: { x: b.x, y: b.y, w: b.w, h: b.h } }
    }
  }
  throw new Error('Invalid analysis request')
}

export async function analyzeMedia(id: unknown, spec: unknown, taskId: unknown): Promise<AnalysisResult> {
  if (!validId(id) || typeof taskId !== 'string') throw new Error('Invalid analysis request')
  return requirePipeline().analyze(id, checkSpec(spec), taskId)
}
export function cancelAnalysis(taskId: unknown): void {
  if (typeof taskId === 'string') requirePipeline().cancelAnalysis(taskId)
}

export async function compoundAudio(id: unknown, mixId: unknown) {
  if (!validId(id)) throw new Error('Invalid compound clip')
  const mix = await takeMix(mixId)
  try {
    return await requirePipeline().setCompoundAudio(id, mix.path, MIX_FORMAT)
  } finally {
    await mix.dispose()
  }
}

export function revealMedia(id: unknown): void {
  const path = validId(id) ? requirePipeline().sourcePath(id) : undefined
  if (path) shell.showItemInFolder(path)
}

async function binaryInfo(path: string, exists: boolean): Promise<BinaryInfo> {
  if (!exists) return { path, version: '', ok: false, error: 'Binary not found' }
  try {
    const { stdout } = await run(path, ['-hide_banner', '-version'])
    const first = stdout.toString('utf8').split(/\r?\n/)[0] ?? ''
    return { path, version: /version (\S+)/.exec(first)?.[1] ?? first, ok: true }
  } catch (err) {
    return { path, version: '', ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

let infoCache: Promise<FfmpegInfo> | null = null

/** Verifies the bundled binaries run, and lists hardware encoders compiled in. Cached per session. */
export function ffmpegInfo(): Promise<FfmpegInfo> {
  infoCache ??= (async () => {
    const b = resolveBinaries()
    const exists = binariesExist(b)
    const [ffmpeg, ffprobe] = await Promise.all([binaryInfo(b.ffmpeg, exists.ffmpeg), binaryInfo(b.ffprobe, exists.ffprobe)])
    let hardwareEncoders: string[] = []
    if (ffmpeg.ok) {
      try {
        const { stdout } = await run(b.ffmpeg, ['-hide_banner', '-encoders'])
        hardwareEncoders = Array.from(stdout.toString('utf8').matchAll(/^\s*V\S*\s+(h264_(?:nvenc|qsv|amf|videotoolbox|vaapi|mf))\b/gm), (m) => m[1])
      } catch {
        /* leave empty */
      }
    }
    return { ffmpeg, ffprobe, hardwareEncoders }
  })()
  return infoCache
}
