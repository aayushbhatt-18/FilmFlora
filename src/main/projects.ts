import { app, BrowserWindow, dialog } from 'electron'
import { mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve } from 'node:path'
import { isProjectPath, parseProject, PROJECT_EXT, type OpenedProject, type ProjectFile, type RecentProject, type RecoveryInfo } from '@shared/projectFile'
import { walkFolder } from './media/importer'

/** Project files on disk: saving, opening, the recent list and the autosave used for crash recovery. */

const FILTERS = [{ name: 'FilmFlora Project', extensions: [PROJECT_EXT] }]
const MAX_PROJECT_BYTES = 512 * 1024 * 1024
const MAX_RECENT = 12

/** Writes beside the target and swaps it in, so a crash or full disk never leaves a half-written project. */
export async function writeSafely(path: string, text: string): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`
  try {
    const f = await open(tmp, 'w')
    try {
      await f.writeFile(text, 'utf8')
      await f.sync()
    } finally {
      await f.close()
    }
    await rename(tmp, path)
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined)
    throw err
  }
}

export function explainFileError(err: unknown): Error {
  const code = (err as NodeJS.ErrnoException).code
  if (code === 'ENOSPC') return new Error('The disk is full')
  if (code === 'EACCES' || code === 'EPERM' || code === 'EROFS') return new Error('FilmFlora is not allowed to write there')
  if (code === 'ENOENT') return new Error('The file or folder no longer exists')
  return err instanceof Error ? err : new Error(String(err))
}

/** Checks a project coming from the renderer by reading it the same way as a file. */
const checked = (file: unknown): ProjectFile => parseProject(JSON.stringify(file))

function withRelative(file: ProjectFile, path: string): ProjectFile {
  const base = dirname(path)
  const rel = Object.fromEntries(file.media.flatMap((m) => (m.path ? [[m.id, relative(base, m.path).replace(/\\/g, '/')]] : [])))
  return { ...file, relative: rel }
}

// ------------------------------------------------------------ saving and opening

export async function saveProject(win: BrowserWindow | null, data: unknown, path: unknown, info: unknown): Promise<string | null> {
  const file = checked(data)
  let target = typeof path === 'string' && isProjectPath(path) ? path : null
  if (!target) {
    const name = file.name.replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 120) || 'Project'
    const opts = { title: 'Save Project', defaultPath: join(app.getPath('documents'), `${name}.${PROJECT_EXT}`), filters: FILTERS }
    const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (r.canceled || !r.filePath) return null
    target = isProjectPath(r.filePath) ? r.filePath : `${r.filePath}.${PROJECT_EXT}`
  }
  try {
    await writeSafely(target, JSON.stringify(withRelative({ ...file, name: basename(target, extname(target)) }, target)))
  } catch (err) {
    throw explainFileError(err)
  }
  const i = (info ?? {}) as { duration?: unknown; thumb?: unknown }
  const thumb = typeof i.thumb === 'string' && i.thumb.startsWith('data:image/jpeg;base64,') && i.thumb.length < 200_000 ? i.thumb : undefined
  await remember({ path: target, name: basename(target, extname(target)), savedAt: new Date().toISOString(), duration: typeof i.duration === 'number' ? i.duration : 0, width: file.sequence.resolution.width, height: file.sequence.resolution.height, thumb })
  return target
}

async function readProject(path: string): Promise<ProjectFile> {
  try {
    if ((await stat(path)).size > MAX_PROJECT_BYTES) throw new Error('The file is too large to be a FilmFlora project')
    return parseProject(await readFile(path, 'utf8'))
  } catch (err) {
    throw explainFileError(err)
  }
}

/** Opens a project file; asks which one when no path is given. Null when the user cancels. */
export async function openProject(win: BrowserWindow | null, path: unknown): Promise<OpenedProject | null> {
  let source = typeof path === 'string' && path ? resolve(path) : null
  if (!source) {
    const opts: Electron.OpenDialogOptions = { title: 'Open Project', properties: ['openFile'], filters: FILTERS }
    const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
    if (r.canceled || !r.filePaths[0]) return null
    source = r.filePaths[0]
  }
  const file = await readProject(source)
  const { width, height } = file.sequence.resolution
  const known = (await readRecent()).find((r) => r.path === source)
  await remember({ name: basename(source, extname(source)), savedAt: file.savedAt, duration: file.sequence.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0), width, height, thumb: known?.thumb, path: source })
  return { path: source, file }
}

// ------------------------------------------------------------ recent projects

const recentFile = () => join(app.getPath('userData'), 'recent.json')

async function readRecent(): Promise<RecentProject[]> {
  try {
    const v = JSON.parse(await readFile(recentFile(), 'utf8')) as unknown
    return Array.isArray(v) ? (v as RecentProject[]).filter((r) => typeof r?.path === 'string' && typeof r.name === 'string') : []
  } catch {
    return []
  }
}

async function remember(entry: RecentProject): Promise<void> {
  const rest = (await readRecent()).filter((r) => r.path !== entry.path)
  await writeSafely(recentFile(), JSON.stringify([entry, ...rest].slice(0, MAX_RECENT))).catch(() => undefined)
  // Also in the taskbar's jump list / the Dock menu.
  if (app.isPackaged) app.addRecentDocument(entry.path)
}

export async function recentProjects(): Promise<RecentProject[]> {
  return Promise.all((await readRecent()).map(async (r) => ({ ...r, missing: !(await stat(r.path).catch(() => null)) })))
}

export async function forgetProject(path: unknown): Promise<void> {
  await writeSafely(recentFile(), JSON.stringify((await readRecent()).filter((r) => r.path !== path)))
}

// ------------------------------------------------------------ autosave

const autosaveFile = () => join(app.getPath('userData'), 'Autosave', `recovery.${PROJECT_EXT}`)
/** Autosaves run in order, so a late write can't bring back a file that was just cleared. */
let tail: Promise<unknown> = Promise.resolve()
const inOrder = <T>(work: () => Promise<T>): Promise<T> => {
  const p = tail.then(work)
  tail = p.catch(() => undefined)
  return p
}

export function autosave(data: unknown, path: unknown): Promise<void> {
  const file = checked(data)
  return inOrder(async () => {
    await mkdir(dirname(autosaveFile()), { recursive: true })
    await writeSafely(autosaveFile(), JSON.stringify({ ...file, original: typeof path === 'string' ? path : null })).catch((e) => {
      throw explainFileError(e)
    })
  })
}

/** Called whenever the work is safe: saved, or given up on purpose. */
export const clearAutosave = (): Promise<void> => inOrder(() => rm(autosaveFile(), { force: true }))

async function readAutosave(): Promise<OpenedProject | null> {
  try {
    const text = await readFile(autosaveFile(), 'utf8')
    const original = (JSON.parse(text) as { original?: unknown }).original
    return { path: typeof original === 'string' ? original : null, file: parseProject(text) }
  } catch {
    return null
  }
}

/** An autosave can only be left behind by a session that didn't end properly. */
export async function recoveryInfo(): Promise<RecoveryInfo | null> {
  const a = await readAutosave()
  return a && { name: a.file.name, savedAt: a.file.savedAt, path: a.path }
}
export const recover = (): Promise<OpenedProject | null> => readAutosave()

// ------------------------------------------------------------ missing media

/** Looks for files by name in a folder (and, if asked, the folders inside it). */
export async function findByName(dir: string, wanted: { id: string; name: string }[], deep: boolean): Promise<Record<string, string>> {
  const { paths } = await walkFolder(dir)
  const byName = new Map<string, string>()
  for (const p of paths) {
    if (!deep && resolve(dirname(p)) !== resolve(dir)) continue
    const key = basename(p).toLowerCase()
    if (!byName.has(key)) byName.set(key, p)
  }
  return Object.fromEntries(wanted.flatMap((w) => (byName.has(w.name.toLowerCase()) ? [[w.id, byName.get(w.name.toLowerCase())!]] : [])))
}

/**
 * Lets the user point at a missing file (`id`) or at a folder to search (`id` null).
 * Other missing files found along the way are returned too.
 */
export async function locateMedia(win: BrowserWindow | null, id: unknown, missing: unknown): Promise<Record<string, string>> {
  const wanted = (Array.isArray(missing) ? missing : []).filter((m): m is { id: string; name: string } => typeof m?.id === 'string' && typeof m.name === 'string')
  const one = wanted.find((w) => w.id === id)
  const opts: Electron.OpenDialogOptions = one
    ? { title: `Find "${one.name}"`, properties: ['openFile'], filters: [{ name: `*${extname(one.name)}`, extensions: [extname(one.name).slice(1) || '*'] }, { name: 'All Files', extensions: ['*'] }] }
    : { title: 'Choose a Folder to Search', properties: ['openDirectory'] }
  const r = win ? await dialog.showOpenDialog(win, opts) : await dialog.showOpenDialog(opts)
  const picked = r.filePaths[0]
  if (r.canceled || !picked) return {}
  if (!one) return findByName(picked, wanted, true)
  return { ...(await findByName(dirname(picked), wanted, false)), [one.id]: picked }
}
