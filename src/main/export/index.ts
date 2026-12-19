import { randomBytes, randomUUID } from 'node:crypto'
import { app, dialog, powerSaveBlocker, shell, type BrowserWindow } from 'electron'
import { readdir, rm, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { EXPORT_FORMATS, formatInfo, QUALITY_LEVELS, type EncoderInfo, type ExportFinished, type ExportRequest, type ExportSettings, type ExportStarted } from '@shared/export'
import type { Resolution } from '@shared/project'
import { resolveBinaries } from '../media/binaries'
import { pipelineOf, validId } from '../media'
import { takeMix } from '../mixfile'
import { encoderWorks, hardwareEncoders } from './hardware'
import { ExportSession } from './session'
import { colourFilters, FrameSource } from './source'

/** IPC-facing side of the export. The renderer draws the frames; this reads source frames and encodes. */

const sessions = new Map<string, { session: ExportSession; preview: string | null }>()
const sources = new Map<string, FrameSource>()
/** Files this app has written, which may be shown in their folder or opened. */
const written = new Set<string>()
let awake: number | null = null

const num = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi
const evenSize = (r: Resolution | undefined): r is Resolution => !!r && num(r.width, 2, 16384) && num(r.height, 2, 16384) && r.width % 2 === 0 && r.height % 2 === 0

function checkSettings(s: ExportSettings | undefined): void {
  const f = s && EXPORT_FORMATS.find((x) => x.id === s.format)
  const r = s?.rate
  const rateOk = r && (r.mode === 'quality' ? QUALITY_LEVELS.includes(r.level) : (r.mode === 'vbr' || r.mode === 'cbr') && num(r.mbps, 0.1, 800))
  if (!s || !f || !rateOk || (f.codecs.length > 0 && !f.codecs.includes(s.codec)) || !num(s.fps, 1, 120) || !num(s.audioKbps, 32, 512)) throw new Error('Invalid export settings')
}

export const listEncoders = (): Promise<EncoderInfo[]> => hardwareEncoders(resolveBinaries().ffmpeg)

async function chooseEncoder(r: ExportRequest): Promise<{ id: string; label: string }> {
  const { codec, hardware, fps, format } = r.settings
  if (hardware && formatInfo(format).codecs.length > 0 && (codec === 'h264' || codec === 'h265')) {
    const hw = (await listEncoders()).find((e) => e.codec === codec)
    // Graphics cards have size limits (often 4096 pixels for H.264): try the real size.
    if (hw && (await encoderWorks(resolveBinaries().ffmpeg, hw.id, codec, r.out.width, r.out.height, fps))) return hw
  }
  return { id: 'software', label: 'Software' }
}

export async function beginExport(request: unknown): Promise<ExportStarted> {
  const r = request as ExportRequest
  checkSettings(r?.settings)
  if (!evenSize(r.out) || !evenSize(r.picture) || r.picture.width > r.out.width || r.picture.height > r.out.height || !num(r.frames, 0, 1e8) || !num(r.seconds, 0, 1e7)) throw new Error('Invalid export request')
  if (r.folder !== null && (typeof r.folder !== 'string' || !isAbsolute(r.folder))) throw new Error('Choose a folder for the file')
  const name =
    String(r.name)
      .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
      .replace(/^[. ]+|[. ]+$/g, '')
      .slice(0, 120) || 'Export'
  const mix = r.mixId ? await takeMix(r.mixId) : null
  try {
    const enc = await chooseEncoder(r)
    const key = r.folder === null ? randomBytes(12).toString('hex') : null
    const session = await ExportSession.start(resolveBinaries().ffmpeg, { ...r, name: key ? 'preview' : name }, enc.id, key ? join(pipelineOf().cacheRoot, key) : r.folder!, mix)
    const id = randomUUID()
    sessions.set(id, { session, preview: key })
    awake ??= powerSaveBlocker.start('prevent-app-suspension')
    return { id, encoder: enc.label }
  } catch (err) {
    await mix?.dispose()
    throw err
  }
}

function sessionOf(id: unknown) {
  const s = sessions.get(id as string)
  if (!s) throw new Error('This export is no longer running')
  return s
}

function drop(id: string): void {
  sessions.delete(id)
  if (sessions.size === 0 && awake !== null) {
    powerSaveBlocker.stop(awake)
    awake = null
  }
}

export async function exportFrame(id: unknown, data: unknown): Promise<void> {
  if (!(data instanceof ArrayBuffer)) throw new Error('Invalid frame')
  await sessionOf(id).session.frame(data)
}

/** Folder of the newest preview file; older ones are deleted. */
let lastPreview: string | null = null
const deletePreview = () => void (lastPreview && rm(lastPreview, { recursive: true, force: true }).catch(() => undefined))

export async function finishExport(id: unknown): Promise<ExportFinished> {
  const { session, preview } = sessionOf(id)
  try {
    const r = await session.finish()
    if (!preview) {
      written.add(r.path)
      return r
    }
    deletePreview()
    lastPreview = session.folder
    return { ...r, url: `ffmedia://cache/${preview}/preview.mp4` }
  } finally {
    drop(id as string)
  }
}

export async function cancelExport(id: unknown): Promise<void> {
  const s = sessions.get(id as string)
  if (!s) return
  drop(id as string)
  await s.session.cancel()
}

/** Called when the app quits. */
export function stopExports(): void {
  for (const s of sources.values()) s.close()
  sources.clear()
  for (const { session } of sessions.values()) session.cancelNow()
  sessions.clear()
  deletePreview()
}

// ------------------------------------------------------------ source frames

const colours = new Map<string, Promise<string>>()

export async function openSource(mediaId: unknown, width: unknown, height: unknown): Promise<string> {
  const media = validId(mediaId) ? pipelineOf().get(mediaId) : undefined
  if (!media || !num(width, 2, 16384) || !num(height, 2, 16384)) throw new Error('Unknown media')
  if (!(await stat(media.path).catch(() => null))) throw new Error(`"${media.name}" is missing`)
  const b = resolveBinaries()
  const key = `${media.path}|${media.mtimeMs}`
  if (!colours.has(key)) colours.set(key, colourFilters(b.ffprobe, media.path).catch(() => ''))
  const id = randomUUID()
  const fps = media.probe.fps && media.probe.fps > 0 ? media.probe.fps : 30
  sources.set(id, new FrameSource(b.ffmpeg, { file: media.path, fps, width: Math.round(width), height: Math.round(height), colour: await colours.get(key)! }))
  return id
}

export async function readSource(id: unknown, frame: unknown, backwards: unknown): Promise<ArrayBuffer> {
  const s = sources.get(id as string)
  if (!s || !num(frame, 0, 1e9)) throw new Error('Unknown video')
  return s.frame(Math.floor(frame), backwards === true)
}

export function closeSource(id: unknown): void {
  sources.get(id as string)?.close()
  sources.delete(id as string)
}

// ------------------------------------------------------------ folders

export const defaultFolder = (): string => join(app.getPath('videos'), 'FilmFlora')

export async function chooseFolder(win: BrowserWindow | null, current: unknown): Promise<string | null> {
  const opts: Electron.OpenDialogOptions = { title: 'Export To', defaultPath: typeof current === 'string' ? current : defaultFolder(), properties: ['openDirectory', 'createDirectory'] }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? null : (r.filePaths[0] ?? null)
}

/** Shows a finished export in its folder, or plays it. */
export async function showExport(path: unknown, open: unknown): Promise<void> {
  if (typeof path !== 'string' || !written.has(path)) return
  if (open !== true) return shell.showItemInFolder(path)
  const st = await stat(path).catch(() => null)
  if (!st) throw new Error('The file is no longer there')
  const error = await shell.openPath(st.isDirectory() ? join(path, (await readdir(path))[0] ?? '') : path)
  if (error) throw new Error(error)
}
