import { create } from 'zustand'
import { packAsset, PROJECT_VERSION, type OpenedProject, type ProjectFile, type RecentProject } from '@shared/projectFile'
import type { AspectRatioId, MediaAsset } from '@shared/project'
import { lutById, registerLut } from '@engine/looks/library'
import { sequenceDuration } from '@engine/timeline'
import { activeRenderer } from '@renderer/components/preview/previewStats'
import { ask } from '@renderer/components/ui/Confirm'
import { assetFromImport } from '@renderer/lib/media'
import { invalidate } from '@renderer/lib/playback/loop'
import { prefs } from '@renderer/lib/prefs'
import { checkLottie, registerLottie } from '@renderer/lib/stickers/lottie'
import { useEditor } from '@renderer/store/editorStore'
import { compoundsIn, mediaWithOpen, refreshCompound } from './compound'
import { exportsPending } from './exports'
import { soundsReady } from './sounds'
import { ipcMessage } from './tasks'

/** Saving, opening, autosave and crash recovery. */

const editor = () => useEditor.getState()
const warn = (text: string) => editor().pushToast(text.replace(/\.?$/, '.'), 'warning')
const nameOf = (path: string) => path.split(/[\\/]/).pop()!.replace(/\.ffproj$/i, '')

interface ProjectState {
  /** The project's file; null until it is saved. */
  path: string | null
  saving: boolean
  /** When unsaved work was last written to the recovery file. */
  autosavedAt: number | null
  recent: RecentProject[]
}
export const useProject = create<ProjectState>()(() => ({ path: null, saving: false, autosavedAt: null, recent: [] }))

export const refreshRecent = async (): Promise<void> => useProject.setState({ recent: await window.filmflora.project.recent().catch(() => []) })
export async function forgetRecent(path: string): Promise<void> {
  await window.filmflora.project.forget(path).catch(() => undefined)
  await refreshRecent()
}

// ------------------------------------------------------------ what is stored

const toBase64 = (f: Float32Array): string => {
  const bytes = new Uint8Array(f.buffer, f.byteOffset, f.byteLength)
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromBase64 = (s: string): Float32Array => new Float32Array(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)).buffer)

/** The main timeline, also while a compound clip is open. */
const mainSequence = () => editor().parents[0]?.sequence ?? editor().sequence

function pack(): ProjectFile {
  const s = editor()
  return {
    app: 'FilmFlora',
    version: PROJECT_VERSION,
    name: s.projectName,
    savedAt: new Date().toISOString(),
    sequence: mainSequence(),
    media: mediaWithOpen(s).map(packAsset),
    mediaFolders: s.mediaFolders,
    luts: s.importedLuts.flatMap((l) => {
      const lut = lutById(l.id)
      return lut ? [{ id: l.id, name: l.name, size: lut.size, data: toBase64(lut.data) }] : []
    }),
    stickers: s.importedStickers
  }
}

function thumbnail(): string | undefined {
  const seq = mainSequence()
  const duration = sequenceDuration(seq)
  const r = activeRenderer()
  if (!r || duration === 0) return undefined
  const W = 320
  const H = Math.max(2, Math.round((W * seq.resolution.height) / seq.resolution.width))
  try {
    // The moment being worked on, if the main timeline is open.
    const t = editor().parents.length === 0 && editor().playhead < duration ? editor().playhead : Math.min(1, duration / 2)
    return r.capture(seq, t, { media: editor().media, useProxies: true }, W, H).toDataURL('image/jpeg', 0.8)
  } catch {
    return undefined
  }
}

// ------------------------------------------------------------ saving

/** Saves the project. False when the user canceled or it failed. */
export async function saveProject(as = false): Promise<boolean> {
  if (editor().screen !== 'editor' || useProject.getState().saving) return false
  useProject.setState({ saving: true })
  const was = editor().dirty
  try {
    const file = pack()
    const info = { duration: sequenceDuration(file.sequence), thumb: thumbnail() }
    // Cleared first: whatever is changed while the file is being written counts as unsaved again.
    useEditor.setState({ dirty: false })
    const saved = await window.filmflora.project.save(file, as ? null : useProject.getState().path, info)
    if (!saved) {
      useEditor.setState({ dirty: was || editor().dirty })
      return false
    }
    useProject.setState({ path: saved })
    useEditor.setState({ projectName: nameOf(saved) })
    if (!editor().dirty) await clearAutosave()
    editor().pushToast(`Saved "${nameOf(saved)}".`, 'success')
    void refreshRecent()
    return true
  } catch (err) {
    useEditor.setState({ dirty: true })
    warn(`The project could not be saved. ${ipcMessage(err)}`)
    return false
  } finally {
    useProject.setState({ saving: false })
  }
}

/** Offers to save unsaved work. False when the user wants to stay. */
export async function leaveProject(): Promise<boolean> {
  const s = editor()
  if (s.screen !== 'editor') return true
  if (s.dirty) {
    const a = await ask({
      title: `Save changes to "${s.projectName}"?`,
      body: 'Your changes will be lost if you don’t save them.',
      choices: [
        { id: 'cancel', label: 'Cancel' },
        { id: 'discard', label: 'Don’t Save' },
        { id: 'save', label: 'Save' }
      ]
    })
    if (a !== 'save' && a !== 'discard') return false
    if (a === 'save' && !(await saveProject())) return false
  }
  await clearAutosave()
  return true
}

// ------------------------------------------------------------ new, open, close

export async function newProject(aspect: AspectRatioId): Promise<boolean> {
  if (!(await leaveProject())) return false
  editor().newProject(aspect)
  useProject.setState({ path: null, autosavedAt: null })
  return true
}

/** Goes back to the welcome screen. */
export async function closeProject(): Promise<void> {
  if (!(await leaveProject())) return
  editor().goToWelcome()
  useProject.setState({ path: null, autosavedAt: null })
  void refreshRecent()
}

export async function openProject(path: string | null = null): Promise<void> {
  if (!(await leaveProject())) return
  try {
    const opened = await window.filmflora.project.open(path)
    if (opened) await load(opened, false)
  } catch (err) {
    warn(`The project could not be opened. ${ipcMessage(err)}`)
    void refreshRecent()
  }
}

async function load({ path, file }: OpenedProject, recovered: boolean): Promise<void> {
  for (const l of file.luts) registerLut(l.id, { size: l.size, data: fromBase64(l.data) })
  const stickers: ProjectFile['stickers'] = []
  for (const s of file.stickers) {
    try {
      await registerLottie(s.id, checkLottie(s.data))
      stickers.push(s)
    } catch {
      warn(`The sticker "${s.name}" in this project is damaged and was left out`)
    }
  }
  editor().loadProject({
    name: path ? nameOf(path) : file.name,
    sequence: file.sequence,
    media: file.media,
    mediaFolders: file.mediaFolders,
    luts: file.luts.map((l) => ({ id: l.id, name: l.name, group: 'Imported' })),
    stickers: stickers as ReturnType<typeof editor>['importedStickers'],
    dirty: recovered
  })
  useProject.setState({ path, autosavedAt: recovered ? Date.now() : null })
  const refs = file.media.filter((m) => m.path).map((m) => ({ id: m.id, path: m.path!, relative: file.relative?.[m.id] }))
  if ((await restoreMedia(refs, path)) > 0) editor().openDialog('relink')
  await refreshCompounds()
}

/** Connects assets to their files. Returns how many could not be found. */
async function restoreMedia(refs: { id: string; path: string; relative?: string }[], projectPath: string | null): Promise<number> {
  if (refs.length === 0) return 0
  const { imported, missing } = await window.filmflora.media.restore(refs, projectPath, { proxyPolicy: editor().proxyPolicy })
  const found = new Map(imported.map((m) => [m.id, m]))
  const lost = new Map(missing.map((m) => [m.id, m.reason]))
  useEditor.setState((s) => ({
    media: s.media.map((a): MediaAsset => {
      const m = found.get(a.id)
      if (m) return { ...a, ...assetFromImport(m, a.folder, a.addedAt), thumbUrl: assetFromImport(m, '', 0).thumbUrl ?? a.thumbUrl, hue: a.hue, missing: undefined }
      return lost.has(a.id) ? { ...a, missing: lost.get(a.id) } : a
    })
  }))
  invalidate()
  return missing.length
}

/** Compound clips get their sound and picture made again, the innermost first. */
async function refreshCompounds(only?: Set<string>): Promise<void> {
  const list = editor()
    .media.filter((m) => m.compound && (!only || only.has(m.id)))
    .map((m) => ({ id: m.id, depth: compoundsIn(m.compound!, editor().media).size }))
    .sort((a, b) => a.depth - b.depth)
  for (const { id } of list) {
    const seq = editor().media.find((m) => m.id === id)?.compound
    if (!seq) continue
    await soundsReady(seq)
    await refreshCompound(id)
  }
}

/** Lets the user point at missing media: one file, or (no id) a folder to search. Returns how many were found. */
export async function relink(id: string | null): Promise<number> {
  const missing = new Map(editor().media.filter((m) => m.missing).map((m) => [m.id, m]))
  const paths = await window.filmflora.media.locate(
    id,
    [...missing.values()].map((m) => ({ id: m.id, name: m.path?.split(/[\\/]/).pop() ?? m.name }))
  )
  const refs = Object.entries(paths).map(([key, path]) => ({ id: key, path }))
  if (refs.length === 0) return 0
  await restoreMedia(refs, null)
  // A sound can't stand in for a picture: put such a mix-up back.
  const wrong = new Set(editor().media.filter((m) => !m.missing && missing.has(m.id) && m.type !== missing.get(m.id)!.type).map((m) => m.id))
  if (wrong.size) {
    const first = missing.get([...wrong][0])!
    void window.filmflora.media.remove([...wrong])
    useEditor.setState((s) => ({ media: s.media.map((m) => (wrong.has(m.id) ? missing.get(m.id)! : m)) }))
    warn(`"${first.name}" can only be replaced by another ${first.type} file`)
  }
  const found = new Set(refs.map((r) => r.id).filter((x) => !editor().media.find((m) => m.id === x)?.missing))
  if (found.size > 0) {
    useEditor.setState({ dirty: true })
    void refreshCompounds(new Set(editor().media.filter((m) => m.compound?.clips.some((c) => c.mediaId && found.has(c.mediaId))).map((m) => m.id)))
  }
  return found.size
}

// ------------------------------------------------------------ autosave

/** What the last autosave contained; unchanged work isn't written again. */
let last: unknown[] = []
let lastAt = Date.now()
const content = () => {
  const s = editor()
  return [s.sequence, s.parents, s.projectName, s.media.length, s.mediaFolders, s.importedLuts, s.importedStickers]
}

async function clearAutosave(): Promise<void> {
  last = content()
  useProject.setState({ autosavedAt: null })
  await window.filmflora.project.clearAutosave().catch(() => undefined)
}

/** Writes unsaved work to the recovery file if something changed since the last time. */
export async function autosaveNow(): Promise<void> {
  const now = content()
  if (editor().screen !== 'editor' || !editor().dirty || editor().gestureStart || now.every((v, i) => v === last[i])) return
  try {
    await window.filmflora.project.autosave(pack(), useProject.getState().path)
    last = now
    // Saved or closed in the meantime: the recovery file is no longer wanted.
    if (editor().screen !== 'editor' || !editor().dirty) await clearAutosave()
    else useProject.setState({ autosavedAt: Date.now() })
  } catch (err) {
    warn(`Autosave failed. ${ipcMessage(err)}`)
  }
}

/** Starts autosave, offers recovery, and answers close requests. Returns a function that stops it all. */
export function startProjects(): () => void {
  const api = window.filmflora
  void refreshRecent()
  void api.app.startup().then(async ({ recovery, open }) => {
    if (recovery) {
      const when = new Date(recovery.savedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })
      const a = await ask({
        title: 'Restore your unsaved work?',
        body: `FilmFlora didn’t close properly last time. "${recovery.name}" was saved automatically on ${when}.`,
        choices: [
          { id: 'discard', label: 'Discard' },
          { id: 'restore', label: 'Restore' }
        ]
      })
      if (a === 'restore') {
        const p = await api.project.recover()
        if (p) return load(p, true)
      } else if (a === 'discard') await clearAutosave()
    }
    if (open) await openProject(open)
  })
  const timer = window.setInterval(() => {
    if (Date.now() - lastAt < prefs().autosaveMinutes * 60_000) return
    lastAt = Date.now()
    void autosaveNow()
  }, 500)
  const offOpen = api.app.onOpenProject((path) => void openProject(path))
  const offClose = api.app.onCloseRequest(() => void answerClose())
  return () => {
    window.clearInterval(timer)
    offOpen()
    offClose()
  }
}

async function answerClose(): Promise<void> {
  const answer = window.filmflora.app.closeAnswer
  void answer('asking')
  const running = exportsPending().length
  if (running > 0) {
    const a = await ask({
      title: running === 1 ? 'An export is still running' : `${running} exports are still running`,
      body: 'Closing FilmFlora stops them. Unfinished files are removed.',
      choices: [
        { id: 'close', label: 'Stop and Close' },
        { id: 'stay', label: 'Keep Exporting' }
      ]
    })
    if (a !== 'close') return answer('stay')
  }
  return answer((await leaveProject()) ? 'close' : 'stay')
}
