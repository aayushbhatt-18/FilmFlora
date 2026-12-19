import { app, desktopCapturer, session, systemPreferences, type DesktopCapturerSource } from 'electron'
import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, rm, stat, writeFile, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import type { RecordingKind, ScreenSource } from '@shared/media'
import { resolveBinaries } from './media/binaries'
import { run } from './media/process'

/**
 * Saves recordings made in the renderer. Chunks are written to disk as they
 * arrive, so a long recording never sits in memory; FFmpeg then turns the
 * browser's streaming format into a normal, seekable, constant-frame-rate file.
 */

const dir = () => join(app.getPath('userData'), 'Recordings')
interface Live {
  kind: RecordingKind
  file: FileHandle
  path: string
  queue: Promise<unknown>
  bytes: number
}
const live = new Map<string, Live>()
const MAX_CHUNK = 64 * 1024 * 1024
const KINDS: RecordingKind[] = ['voice', 'screen', 'webcam']

const exists = (p: string) =>
  stat(p).then(
    () => true,
    () => false
  )

export async function beginRecording(kind: unknown): Promise<string> {
  if (!KINDS.includes(kind as RecordingKind)) throw new Error('Invalid recording')
  await mkdir(dir(), { recursive: true })
  const id = randomUUID()
  const path = join(dir(), `${id}.webm.part`)
  live.set(id, { kind: kind as RecordingKind, file: await open(path, 'w'), path, queue: Promise.resolve(), bytes: 0 })
  return id
}

export async function recordingChunk(id: unknown, data: unknown): Promise<void> {
  const r = live.get(id as string)
  if (!r || !(data instanceof ArrayBuffer) || data.byteLength > MAX_CHUNK) throw new Error('Invalid recording data')
  r.bytes += data.byteLength
  const write = r.queue.then(() => r.file.write(Buffer.from(data)))
  r.queue = write.catch(() => undefined)
  await write
}

/** Takes a recording out of the live list and closes its file. */
async function close(id: unknown): Promise<Live | undefined> {
  const r = live.get(id as string)
  if (!r) return undefined
  live.delete(id as string)
  await r.queue
  await r.file.close()
  return r
}

const LABEL: Record<RecordingKind, string> = { voice: 'Voiceover', screen: 'Screen Recording', webcam: 'Webcam Recording' }

export async function finishRecording(id: unknown): Promise<string> {
  const r = await close(id)
  if (!r) throw new Error('Unknown recording')
  const ext = r.kind === 'voice' ? 'wav' : 'mp4'
  const tmp = `${r.path}.${ext}`
  try {
    if (r.bytes === 0) throw new Error('Nothing was recorded')
    const args = ['-v', 'error', '-y', '-fflags', '+genpts', '-i', r.path]
    if (r.kind === 'voice') args.push('-vn', '-ar', '48000', '-c:a', 'pcm_s16le')
    else {
      // prettier-ignore
      args.push('-map', '0:v:0', '-map', '0:a:0?', '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-r', '30',
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart')
    }
    await run(resolveBinaries().ffmpeg, [...args, tmp])
    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replace(/:/g, '.')
    const base = `${LABEL[r.kind]} ${stamp}`
    let out = join(dir(), `${base}.${ext}`)
    for (let n = 2; await exists(out); n++) out = join(dir(), `${base} (${n}).${ext}`)
    await rename(tmp, out)
    return out
  } finally {
    await rm(r.path, { force: true })
    await rm(tmp, { force: true })
  }
}

export async function cancelRecording(id: unknown): Promise<void> {
  const r = await close(id)
  if (r) await rm(r.path, { force: true })
}

// ------------------------------------------------------------ library sounds

const libraryDir = () => join(app.getPath('userData'), 'Library')
const soundPath = (name: unknown): string => {
  if (typeof name !== 'string' || !/^[\w &'-]{1,60}$/.test(name)) throw new Error('Invalid sound name')
  return join(libraryDir(), `${name}.wav`)
}

export async function findLibrarySound(name: unknown): Promise<string | null> {
  const p = soundPath(name)
  return (await exists(p)) ? p : null
}

export async function saveLibrarySound(name: unknown, data: unknown): Promise<string> {
  const p = soundPath(name)
  if (!(data instanceof ArrayBuffer) || data.byteLength > 256 * 1024 * 1024) throw new Error('Invalid sound')
  await mkdir(libraryDir(), { recursive: true })
  await writeFile(`${p}.part`, Buffer.from(data))
  await rename(`${p}.part`, p)
  return p
}

// ------------------------------------------------------------ permissions and screens

let chosen: { id: string; audio: boolean } | null = null
let sources: DesktopCapturerSource[] = []

export async function screenSources(): Promise<ScreenSource[]> {
  const isScreen = (s: DesktopCapturerSource) => s.id.startsWith('screen:')
  for (let tries = 1; ; tries++) {
    sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } })
    // The first answer can come before the system has drawn a picture of the screen.
    if (tries === 5 || sources.some((s) => isScreen(s) && !s.thumbnail.isEmpty())) break
    await new Promise((r) => setTimeout(r, 300))
  }
  // Windows without a picture are minimized. A screen can be recorded without one, except on a Mac, where that means it isn't allowed.
  return sources.filter((s) => !s.thumbnail.isEmpty() || (isScreen(s) && process.platform !== 'darwin')).map((s) => ({ id: s.id, name: s.name, thumb: s.thumbnail.isEmpty() ? '' : s.thumbnail.toDataURL(), screen: isScreen(s) }))
}

/** Picks what the next getDisplayMedia() call in the app records. */
export function chooseScreen(id: unknown, audio: unknown): void {
  chosen = { id: String(id), audio: audio === true }
}

/** macOS asks for microphone and camera access per app; elsewhere the system only reports failures. */
export async function askMediaAccess(kind: unknown): Promise<boolean> {
  if (process.platform !== 'darwin') return true
  return systemPreferences.askForMediaAccess(kind === 'camera' ? 'camera' : 'microphone')
}

/** Only FilmFlora's own page may use the microphone, camera and screen; every other permission is refused. */
export function setupPermissions(): void {
  const s = session.defaultSession
  const dev = app.isPackaged ? undefined : process.env['ELECTRON_RENDERER_URL']
  const own = (url: string | undefined) => !!url && (url.startsWith('file://') || (!!dev && url.startsWith(dev)))
  const allowed = new Set<string>(['media', 'display-capture', 'clipboard-sanitized-write', 'fullscreen'])
  s.setPermissionRequestHandler((wc, permission, done) => done(allowed.has(permission) && own(wc.getURL())))
  s.setPermissionCheckHandler((wc, permission) => allowed.has(permission) && own(wc?.getURL()))
  s.setDisplayMediaRequestHandler((_request, done) => {
    const pick = chosen && sources.find((x) => x.id === chosen!.id)
    const audio = chosen?.audio
    chosen = null
    // An empty answer makes getDisplayMedia() fail in the page, which reports it.
    if (!pick) return done({})
    // System sound can be captured on Windows only.
    done({ video: pick, ...(audio && process.platform === 'win32' ? { audio: 'loopback' as const } : {}) })
  })
}
