import { app, BrowserWindow, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { IpcArgs, IpcChannel, IpcResult } from '@shared/ipc'
import { logError, showLogs } from './log'
import { autosave, clearAutosave, forgetProject, locateMedia, openProject, recentProjects, recover, recoveryInfo, saveProject } from './projects'
import { checkForUpdate, downloadUpdate, installUpdate, updateState } from './updates'
import { closeAnswer, restart, setWindowColor, takeStartupProject } from './window'
import { analyzeMedia, audioVariant, cacheInfo, cancelAnalysis, chooseCacheDir, clearCache, restoreMedia, compoundAudio, createProxy, deleteProxy, ffmpegInfo, importMedia, pickMedia, removeMedia, revealMedia } from './media'
import { cancelAiTask, downloadModel, listModels, maskAt, matte, removeModel, speak, subjects, transcribeMix, voices } from './ai'
import { beginExport, cancelExport, chooseFolder, closeSource, defaultFolder, exportFrame, finishExport, listEncoders, openSource, readSource, showExport } from './export'
import { beginMix, dropMix, mixChunk } from './mixfile'
import { askMediaAccess, beginRecording, cancelRecording, chooseScreen, findLibrarySound, finishRecording, recordingChunk, saveLibrarySound, screenSources } from './recording'

type Handler<C extends IpcChannel> = (
  event: IpcMainInvokeEvent,
  ...args: IpcArgs<C>
) => IpcResult<C> | Promise<IpcResult<C>>

/** Only the app's own page may call IPC: the dev server in development, the bundled file otherwise. */
function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? ''
  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl && url.startsWith(devUrl)) return true
  return url.startsWith('file://')
}

/** Registers a handler whose signature is checked against the shared IPC contract. */
function handle<C extends IpcChannel>(channel: C, handler: Handler<C>): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event)) throw new Error(`Blocked IPC call to ${channel} from an untrusted frame`)
    return handler(event, ...(args as IpcArgs<C>))
  })
}

const PNG_PREFIX = 'data:image/png;base64,'
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024

const MAX_TEXT_BYTES = 32 * 1024 * 1024
const TEXT_KINDS = { srt: 'SubRip Subtitles', vtt: 'WebVTT Subtitles' } as const

/** Strips what is not allowed in a file name on some platform; letters of any language stay. */
const safeFileName = (name: unknown, fallback: string): string =>
  String(name)
    .replace(/[<>:"/\\|?*\u0000-\u001f]+/g, '_')
    .replace(/^[. ]+|[. ]+$/g, '')
    .slice(0, 120) || fallback

export function registerIpcHandlers(): void {
  handle('app:info', () => ({
    name: app.getName(),
    version: app.getVersion(),
    platform: process.platform,
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  }))

  handle('file:save-snapshot', async (event, pngDataUrl, suggestedName) => {
    if (typeof pngDataUrl !== 'string' || !pngDataUrl.startsWith(PNG_PREFIX)) {
      throw new Error('Snapshot must be a PNG data URL')
    }
    const bytes = Buffer.from(pngDataUrl.slice(PNG_PREFIX.length), 'base64')
    if (bytes.length === 0 || bytes.length > MAX_SNAPSHOT_BYTES) {
      throw new Error('Snapshot size is out of range')
    }
    const safeName = safeFileName(suggestedName, 'snapshot')
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: 'Save Snapshot',
      defaultPath: join(app.getPath('pictures'), `${safeName}.png`),
      filters: [{ name: 'PNG Image', extensions: ['png'] }]
    }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { saved: false }
    await writeFile(result.filePath, bytes)
    return { saved: true, filePath: result.filePath }
  })

  handle('file:save-text', async (event, text, suggestedName, kind) => {
    if (typeof text !== 'string' || text.length > MAX_TEXT_BYTES || !Object.hasOwn(TEXT_KINDS, kind)) throw new Error('Nothing valid to save')
    const win = BrowserWindow.fromWebContents(event.sender)
    const options = {
      title: 'Save Subtitles',
      defaultPath: join(app.getPath('documents'), `${safeFileName(suggestedName, 'subtitles')}.${kind}`),
      filters: [{ name: TEXT_KINDS[kind], extensions: [kind] }]
    }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return { saved: false }
    await writeFile(result.filePath, text, 'utf8')
    return { saved: true, filePath: result.filePath }
  })

  handle('shell:open-external', async (_event, url) => {
    // Only ever open web links in the system browser.
    if (typeof url !== 'string' || !/^https:\/\//i.test(url)) throw new Error('Only https URLs are allowed')
    await shell.openExternal(url)
  })

  handle('media:pick', (event, kind) => pickMedia(BrowserWindow.fromWebContents(event.sender), kind === 'folder' ? 'folder' : 'files'))
  handle('media:import', (_event, paths, options) => importMedia(paths, options))
  handle('media:create-proxy', (_event, id) => createProxy(id))
  handle('media:delete-proxy', (_event, id) => deleteProxy(id))
  handle('media:remove', (_event, ids) => removeMedia(ids))
  handle('media:reveal', (_event, id) => revealMedia(id))
  handle('media:audio-variant', (_event, id, spec) => audioVariant(id, spec))
  handle('media:analyze', (_event, id, spec, taskId) => analyzeMedia(id, spec, taskId))
  handle('media:cancel-analysis', (_event, taskId) => cancelAnalysis(taskId))
  handle('media:compound-audio', (_event, id, mixId) => compoundAudio(id, mixId))
  handle('ai:models', () => listModels())
  handle('ai:download', (_e, model, taskId) => downloadModel(model, taskId))
  handle('ai:remove-model', (_e, model) => removeModel(model))
  handle('ai:cancel', (_e, taskId) => cancelAiTask(taskId))
  handle('ai:transcribe', (_e, mixId, options, taskId) => transcribeMix(mixId, options, taskId))
  handle('ai:matte', (_e, id, spec, taskId) => matte(id, spec, taskId))
  handle('ai:mask', (_e, id, at, points) => maskAt(id, at, points))
  handle('ai:subjects', (_e, id, from, to, taskId) => subjects(id, from, to, taskId))
  handle('ai:voices', () => voices())
  handle('ai:speak', (_e, text, voice, rate) => speak(text, voice, rate))
  handle('export:encoders', () => listEncoders())
  handle('export:folder', () => defaultFolder())
  handle('export:choose-folder', (event, current) => chooseFolder(BrowserWindow.fromWebContents(event.sender), current))
  handle('export:begin', (_e, request) => beginExport(request))
  handle('export:frame', (_e, id, data) => exportFrame(id, data))
  handle('export:finish', (_e, id) => finishExport(id))
  handle('export:cancel', (_e, id) => cancelExport(id))
  handle('export:show', (_e, path, open) => showExport(path, open))
  handle('export:open-source', (_e, id, w, h) => openSource(id, w, h))
  handle('export:read-source', (_e, id, n, back) => readSource(id, n, back))
  handle('export:close-source', (_e, id) => closeSource(id))
  handle('mix:begin', () => beginMix())
  handle('mix:chunk', (_event, id, data) => mixChunk(id, data))
  handle('mix:cancel', (_event, id) => dropMix(id))
  handle('record:sources', () => screenSources())
  handle('record:choose-screen', (_event, id, audio) => chooseScreen(id, audio))
  handle('record:ask-access', (_event, kind) => askMediaAccess(kind))
  handle('record:begin', (_event, kind) => beginRecording(kind))
  handle('record:chunk', (_event, id, data) => recordingChunk(id, data))
  handle('record:finish', (_event, id) => finishRecording(id))
  handle('record:cancel', (_event, id) => cancelRecording(id))
  handle('library:find-sound', (_event, name) => findLibrarySound(name))
  handle('library:save-sound', (_event, name, wav) => saveLibrarySound(name, wav))
  handle('media:ffmpeg-info', () => ffmpegInfo())
  handle('media:restore', (_event, refs, path, options) => restoreMedia(refs, path, options))
  handle('media:locate', (event, id, missing) => locateMedia(BrowserWindow.fromWebContents(event.sender), id, missing))
  handle('project:save', (event, file, path, info) => saveProject(BrowserWindow.fromWebContents(event.sender), file, path, info))
  handle('project:open', (event, path) => openProject(BrowserWindow.fromWebContents(event.sender), path))
  handle('project:recent', () => recentProjects())
  handle('project:forget', (_event, path) => forgetProject(path))
  handle('project:autosave', (_event, file, path) => autosave(file, path))
  handle('project:clear-autosave', () => clearAutosave())
  handle('project:recover', () => recover())
  handle('app:startup', async () => ({ recovery: await recoveryInfo(), open: takeStartupProject() }))
  handle('app:close-answer', (_event, answer) => closeAnswer(answer))
  handle('app:set-theme', (event, background) => setWindowColor(BrowserWindow.fromWebContents(event.sender), background))
  handle('update:state', () => updateState())
  handle('update:check', () => checkForUpdate())
  handle('update:download', () => downloadUpdate())
  handle('update:install', () => installUpdate())
  handle('app:restart', () => restart())
  handle('app:log-error', (_event, where, text) => logError(String(where).slice(0, 100), text))
  handle('app:show-logs', () => showLogs())
  handle('cache:info', () => cacheInfo())
  handle('cache:clear', () => clearCache())
  handle('cache:choose', (event, reset) => chooseCacheDir(BrowserWindow.fromWebContents(event.sender), reset))
}
