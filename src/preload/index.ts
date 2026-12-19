import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { FilmFloraApi, IpcArgs, IpcChannel, IpcEvents, IpcResult } from '@shared/ipc'

/** Contract-checked wrapper around ipcRenderer.invoke. Errors are shown to the user, so they lose Electron's technical prefix. */
function invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<C>> {
  return (ipcRenderer.invoke(channel, ...args) as Promise<IpcResult<C>>).catch((err: Error) => {
    throw new Error(err.message.replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, ''))
  })
}

/** Subscribes to a main → renderer event without exposing ipcRenderer itself. */
function on<E extends keyof IpcEvents>(channel: E, listener: (payload: IpcEvents[E]) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: IpcEvents[E]) => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => ipcRenderer.removeListener(channel, wrapped)
}

const api: FilmFloraApi = {
  platform: process.platform,
  getAppInfo: () => invoke('app:info'),
  saveSnapshot: (pngDataUrl, suggestedName) => invoke('file:save-snapshot', pngDataUrl, suggestedName),
  saveText: (text, suggestedName, kind) => invoke('file:save-text', text, suggestedName, kind),
  openExternal: (url) => invoke('shell:open-external', url),
  app: {
    startup: () => invoke('app:startup'),
    closeAnswer: (answer) => invoke('app:close-answer', answer),
    onCloseRequest: (listener) => on('app:close-request', () => listener()),
    onOpenProject: (listener) => on('app:open-project', listener),
    setTheme: (background) => invoke('app:set-theme', background),
    restart: () => invoke('app:restart'),
    logError: (where, text) => invoke('app:log-error', where, text),
    showLogs: () => invoke('app:show-logs')
  },
  update: {
    state: () => invoke('update:state'),
    check: () => invoke('update:check'),
    download: () => invoke('update:download'),
    install: () => invoke('update:install'),
    onState: (listener) => on('update:state', listener)
  },
  project: {
    save: (file, path, info) => invoke('project:save', file, path, info),
    open: (path) => invoke('project:open', path),
    recent: () => invoke('project:recent'),
    forget: (path) => invoke('project:forget', path),
    autosave: (file, path) => invoke('project:autosave', file, path),
    clearAutosave: () => invoke('project:clear-autosave'),
    recover: () => invoke('project:recover')
  },
  cache: {
    info: () => invoke('cache:info'),
    clear: () => invoke('cache:clear'),
    choose: (reset) => invoke('cache:choose', reset)
  },
  record: {
    sources: () => invoke('record:sources'),
    chooseScreen: (id, systemAudio) => invoke('record:choose-screen', id, systemAudio),
    askAccess: (kind) => invoke('record:ask-access', kind),
    begin: (kind) => invoke('record:begin', kind),
    chunk: (id, data) => invoke('record:chunk', id, data),
    finish: (id) => invoke('record:finish', id),
    cancel: (id) => invoke('record:cancel', id)
  },
  mix: {
    begin: () => invoke('mix:begin'),
    chunk: (id, data) => invoke('mix:chunk', id, data),
    cancel: (id) => invoke('mix:cancel', id)
  },
  onTaskProgress: (listener) => on('task:progress', listener),
  ai: {
    models: () => invoke('ai:models'),
    download: (model, taskId) => invoke('ai:download', model, taskId),
    removeModel: (model) => invoke('ai:remove-model', model),
    cancel: (taskId) => invoke('ai:cancel', taskId),
    transcribe: (mixId, options, taskId) => invoke('ai:transcribe', mixId, options, taskId),
    matte: (id, spec, taskId) => invoke('ai:matte', id, spec, taskId),
    mask: (id, at, points) => invoke('ai:mask', id, at, points),
    subjects: (id, from, to, taskId) => invoke('ai:subjects', id, from, to, taskId),
    voices: () => invoke('ai:voices'),
    speak: (text, voice, rate) => invoke('ai:speak', text, voice, rate)
  },
  export: {
    encoders: () => invoke('export:encoders'),
    folder: () => invoke('export:folder'),
    chooseFolder: (current) => invoke('export:choose-folder', current),
    begin: (request) => invoke('export:begin', request),
    frame: (id, data) => invoke('export:frame', id, data),
    finish: (id) => invoke('export:finish', id),
    cancel: (id) => invoke('export:cancel', id),
    show: (path, open) => invoke('export:show', path, open),
    openSource: (mediaId, width, height) => invoke('export:open-source', mediaId, width, height),
    readSource: (id, frame, backwards) => invoke('export:read-source', id, frame, backwards),
    closeSource: (id) => invoke('export:close-source', id)
  },
  library: {
    findSound: (name) => invoke('library:find-sound', name),
    saveSound: (name, wav) => invoke('library:save-sound', name, wav)
  },
  media: {
    pick: (kind) => invoke('media:pick', kind),
    import: (paths, options) => invoke('media:import', paths, options),
    restore: (refs, projectPath, options) => invoke('media:restore', refs, projectPath, options),
    locate: (id, missing) => invoke('media:locate', id, missing),
    createProxy: (id) => invoke('media:create-proxy', id),
    deleteProxy: (id) => invoke('media:delete-proxy', id),
    remove: (ids) => invoke('media:remove', ids),
    reveal: (id) => invoke('media:reveal', id),
    audioVariant: (id, spec) => invoke('media:audio-variant', id, spec),
    analyze: (id, spec, taskId) => invoke('media:analyze', id, spec, taskId),
    cancelAnalysis: (taskId) => invoke('media:cancel-analysis', taskId),
    compoundAudio: (id, mixId) => invoke('media:compound-audio', id, mixId),
    ffmpegInfo: () => invoke('media:ffmpeg-info'),
    // File.path was removed in Electron 32; webUtils is the supported replacement.
    pathForFile: (file) => {
      try {
        return webUtils.getPathForFile(file)
      } catch {
        return ''
      }
    },
    onJob: (listener) => on('media:job', listener)
  }
}

contextBridge.exposeInMainWorld('filmflora', api)
