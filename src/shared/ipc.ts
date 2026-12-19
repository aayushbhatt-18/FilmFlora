/**
 * Typed IPC contract between the renderer (via preload) and the main process.
 *
 * Every channel is declared once here with its argument tuple and result type.
 * The main process registers handlers with `IpcHandler<C>` and the preload
 * exposes a matching `invoke`, so a mismatch is a compile error on both sides.
 */

import type { CutPoint, MaskPicture, MatteInfo, MatteSpec, ModelId, ModelState, SubjectResult, Transcript, TranscribeOptions, Voice } from './ai'
import type { AnalysisResult, AnalysisSpec, TaskProgress } from './analysis'
import type { EncoderInfo, ExportFinished, ExportRequest, ExportStarted } from './export'
import type { MediaRef, OpenedProject, ProjectFile, RecentProject, RecoveryInfo } from './projectFile'
import type { CacheInfo, RestoreResult, WaveformInfo, AudioVariantSpec, ConformedAudio, FfmpegInfo, ImportOptions, ImportResult, MediaJobUpdate, PickResult, RecordingKind, ScreenSource } from './media'

export interface AppInfo {
  name: string
  version: string
  platform: string
  electron: string
  chrome: string
  node: string
}

export interface SaveSnapshotResult {
  saved: boolean
  filePath?: string
}

export interface StartupInfo {
  /** Work left behind by a session that didn't end properly. */
  recovery: RecoveryInfo | null
  /** Project the app was started with. */
  open: string | null
}
/** 'asking': the user is being asked, keep waiting. */
export type CloseAnswer = 'asking' | 'close' | 'stay'

/** Text formats the app saves through a save dialog. */
export type TextFileKind = 'srt' | 'vtt'

export interface IpcContract {
  'app:info': { args: []; result: AppInfo }
  'file:save-snapshot': { args: [pngDataUrl: string, suggestedName: string]; result: SaveSnapshotResult }
  'file:save-text': { args: [text: string, suggestedName: string, kind: TextFileKind]; result: SaveSnapshotResult }
  'shell:open-external': { args: [url: string]; result: void }
  'media:pick': { args: [kind: 'files' | 'folder']; result: PickResult }
  'media:import': { args: [paths: string[], options: ImportOptions]; result: ImportResult }
  'media:create-proxy': { args: [mediaId: string]; result: void }
  'media:delete-proxy': { args: [mediaId: string]; result: void }
  'media:remove': { args: [mediaIds: string[]]; result: void }
  'media:reveal': { args: [mediaId: string]; result: void }
  'media:audio-variant': { args: [mediaId: string, spec: AudioVariantSpec]; result: ConformedAudio }
  'media:analyze': { args: [mediaId: string, spec: AnalysisSpec, taskId: string]; result: AnalysisResult }
  'media:cancel-analysis': { args: [taskId: string]; result: void }
  'media:compound-audio': { args: [mediaId: string, mixId: string]; result: { audio: ConformedAudio; waveform: WaveformInfo } }
  'mix:begin': { args: []; result: string }
  'mix:chunk': { args: [id: string, data: ArrayBuffer]; result: void }
  'mix:cancel': { args: [id: string]; result: void }
  'record:sources': { args: []; result: ScreenSource[] }
  'record:choose-screen': { args: [id: string, systemAudio: boolean]; result: void }
  'record:ask-access': { args: [kind: 'microphone' | 'camera']; result: boolean }
  'record:begin': { args: [kind: RecordingKind]; result: string }
  'record:chunk': { args: [id: string, data: ArrayBuffer]; result: void }
  'record:finish': { args: [id: string]; result: string }
  'record:cancel': { args: [id: string]; result: void }
  'library:find-sound': { args: [name: string]; result: string | null }
  'library:save-sound': { args: [name: string, wav: ArrayBuffer]; result: string }
  'ai:models': { args: []; result: ModelState[] }
  'ai:download': { args: [model: ModelId, taskId: string]; result: void }
  'ai:remove-model': { args: [model: ModelId]; result: void }
  'ai:cancel': { args: [taskId: string]; result: void }
  'ai:transcribe': { args: [mixId: string, options: TranscribeOptions, taskId: string]; result: Transcript }
  'ai:matte': { args: [mediaId: string, spec: MatteSpec, taskId: string]; result: MatteInfo }
  'ai:mask': { args: [mediaId: string, at: number, points: CutPoint[]]; result: MaskPicture }
  'ai:subjects': { args: [mediaId: string, from: number, to: number, taskId: string]; result: SubjectResult }
  'ai:voices': { args: []; result: Voice[] }
  'ai:speak': { args: [text: string, voice: string, rate: number]; result: string }
  'export:encoders': { args: []; result: EncoderInfo[] }
  'export:folder': { args: []; result: string }
  'export:choose-folder': { args: [current: string]; result: string | null }
  'export:begin': { args: [request: ExportRequest]; result: ExportStarted }
  'export:frame': { args: [id: string, data: ArrayBuffer]; result: void }
  'export:finish': { args: [id: string]; result: ExportFinished }
  'export:cancel': { args: [id: string]; result: void }
  'export:show': { args: [path: string, open: boolean]; result: void }
  'export:open-source': { args: [mediaId: string, width: number, height: number]; result: string }
  'export:read-source': { args: [id: string, frame: number, backwards: boolean]; result: ArrayBuffer }
  'export:close-source': { args: [id: string]; result: void }
  'media:ffmpeg-info': { args: []; result: FfmpegInfo }
  'media:restore': { args: [refs: MediaRef[], projectPath: string | null, options: ImportOptions]; result: RestoreResult }
  'media:locate': { args: [id: string | null, missing: { id: string; name: string }[]]; result: Record<string, string> }
  'project:save': { args: [file: ProjectFile, path: string | null, info: { duration: number; thumb?: string }]; result: string | null }
  'project:open': { args: [path: string | null]; result: OpenedProject | null }
  'project:recent': { args: []; result: RecentProject[] }
  'project:forget': { args: [path: string]; result: void }
  'project:autosave': { args: [file: ProjectFile, path: string | null]; result: void }
  'project:clear-autosave': { args: []; result: void }
  'project:recover': { args: []; result: OpenedProject | null }
  'app:startup': { args: []; result: StartupInfo }
  'app:close-answer': { args: [answer: CloseAnswer]; result: void }
  'app:set-theme': { args: [background: string]; result: void }
  'update:state': { args: []; result: UpdateState }
  'update:check': { args: []; result: UpdateState }
  'update:download': { args: []; result: UpdateState }
  'update:install': { args: []; result: void }
  'app:restart': { args: []; result: void }
  'app:log-error': { args: [where: string, text: string]; result: void }
  'app:show-logs': { args: []; result: void }
  'cache:info': { args: []; result: CacheInfo }
  'cache:clear': { args: []; result: CacheInfo }
  'cache:choose': { args: [reset: boolean]; result: CacheInfo }
}

export interface UpdateState {
  /** `unsupported`: not an installed app (development, or a Linux build that isn't an AppImage). */
  status: 'idle' | 'unsupported' | 'checking' | 'current' | 'available' | 'downloading' | 'ready'
  /** The new version. */
  version?: string
  /** Share downloaded, 0..1. */
  progress?: number
  /** Why the last step failed. */
  error?: string
}

/** Events pushed from main to renderer. */
export interface IpcEvents {
  'media:job': MediaJobUpdate
  'task:progress': TaskProgress
  /** A project was opened from the desktop (double-click, taskbar). */
  'app:open-project': string
  'update:state': UpdateState
  /** The window is about to close; answer with `app:close-answer`. */
  'app:close-request': null
}

export type IpcChannel = keyof IpcContract
export type IpcArgs<C extends IpcChannel> = IpcContract[C]['args']
export type IpcResult<C extends IpcChannel> = IpcContract[C]['result']

/** The API object the preload script exposes on `window.filmflora`. */
export interface FilmFloraApi {
  /** `process.platform` of the host OS, available synchronously for layout decisions. */
  platform: string
  getAppInfo(): Promise<AppInfo>
  saveSnapshot(pngDataUrl: string, suggestedName: string): Promise<SaveSnapshotResult>
  saveText(text: string, suggestedName: string, kind: TextFileKind): Promise<SaveSnapshotResult>
  openExternal(url: string): Promise<void>
  app: {
    startup(): Promise<StartupInfo>
    closeAnswer(answer: CloseAnswer): Promise<void>
    onCloseRequest(listener: () => void): () => void
    onOpenProject(listener: (path: string) => void): () => void
    /** Colour behind the window's own buttons. */
    setTheme(background: string): Promise<void>
    restart(): Promise<void>
    /** Writes to the local error log. */
    logError(where: string, text: string): Promise<void>
    showLogs(): Promise<void>
  }
  update: {
    state(): Promise<UpdateState>
    check(): Promise<UpdateState>
    download(): Promise<UpdateState>
    /** Closes the app, after asking about unsaved work, and starts the new version. */
    install(): Promise<void>
    onState(listener: (state: UpdateState) => void): () => void
  }
  project: {
    /** Asks for a file when `path` is null. Returns the path, or null when canceled. */
    save(file: ProjectFile, path: string | null, info: { duration: number; thumb?: string }): Promise<string | null>
    open(path: string | null): Promise<OpenedProject | null>
    recent(): Promise<RecentProject[]>
    forget(path: string): Promise<void>
    autosave(file: ProjectFile, path: string | null): Promise<void>
    clearAutosave(): Promise<void>
    recover(): Promise<OpenedProject | null>
  }
  cache: {
    info(): Promise<CacheInfo>
    clear(): Promise<CacheInfo>
    choose(reset: boolean): Promise<CacheInfo>
  }
  /** Microphone, camera and screen recording. Files are written by the main process as chunks arrive. */
  record: {
    sources(): Promise<ScreenSource[]>
    /** What the next getDisplayMedia() call records. */
    chooseScreen(id: string, systemAudio: boolean): Promise<void>
    askAccess(kind: 'microphone' | 'camera'): Promise<boolean>
    begin(kind: RecordingKind): Promise<string>
    chunk(id: string, data: ArrayBuffer): Promise<void>
    /** Finishes the file and returns its path. */
    finish(id: string): Promise<string>
    cancel(id: string): Promise<void>
  }
  /** Mixed-down audio (interleaved stereo float, 48 kHz) sent to the main process in pieces. */
  mix: {
    begin(): Promise<string>
    chunk(id: string, data: ArrayBuffer): Promise<void>
    cancel(id: string): Promise<void>
  }
  onTaskProgress(listener: (p: TaskProgress) => void): () => void
  /** AI tools. Long work reports through `onTaskProgress` under its task id. */
  ai: {
    models(): Promise<ModelState[]>
    download(model: ModelId, taskId: string): Promise<void>
    removeModel(model: ModelId): Promise<void>
    cancel(taskId: string): Promise<void>
    /** Transcribes (and uses up) a finished mix. */
    transcribe(mixId: string, options: TranscribeOptions, taskId: string): Promise<Transcript>
    matte(mediaId: string, spec: MatteSpec, taskId: string): Promise<MatteInfo>
    mask(mediaId: string, at: number, points: CutPoint[]): Promise<MaskPicture>
    subjects(mediaId: string, from: number, to: number, taskId: string): Promise<SubjectResult>
    voices(): Promise<Voice[]>
    /** Returns the path of the spoken sound file. */
    speak(text: string, voice: string, rate: number): Promise<string>
  }
  /** Export: the renderer draws, the main process decodes source frames and encodes. */
  export: {
    encoders(): Promise<EncoderInfo[]>
    folder(): Promise<string>
    chooseFolder(current: string): Promise<string | null>
    begin(request: ExportRequest): Promise<ExportStarted>
    /** Resolves when the encoder has room for more. */
    frame(id: string, data: ArrayBuffer): Promise<void>
    finish(id: string): Promise<ExportFinished>
    cancel(id: string): Promise<void>
    show(path: string, open: boolean): Promise<void>
    openSource(mediaId: string, width: number, height: number): Promise<string>
    /** RGBA pixels of one source frame. */
    readSource(id: string, frame: number, backwards: boolean): Promise<ArrayBuffer>
    closeSource(id: string): Promise<void>
  }
  /** Synthesised sounds of the audio library, kept as files. */
  library: {
    findSound(name: string): Promise<string | null>
    saveSound(name: string, wav: ArrayBuffer): Promise<string>
  }
  media: {
    pick(kind: 'files' | 'folder'): Promise<PickResult>
    import(paths: string[], options: ImportOptions): Promise<ImportResult>
    /** Finds an opened project's media again, keeping its ids. */
    restore(refs: MediaRef[], projectPath: string | null, options: ImportOptions): Promise<RestoreResult>
    /** Asks where a missing file is (or, with no id, which folder to search). Returns paths by id. */
    locate(id: string | null, missing: { id: string; name: string }[]): Promise<Record<string, string>>
    createProxy(mediaId: string): Promise<void>
    deleteProxy(mediaId: string): Promise<void>
    remove(mediaIds: string[]): Promise<void>
    reveal(mediaId: string): Promise<void>
    /** Makes a denoised / pitch-shifted copy of a file's audio (cached). */
    audioVariant(mediaId: string, spec: AudioVariantSpec): Promise<ConformedAudio>
    /** Background video analysis; progress arrives through `onTaskProgress` under `taskId`. */
    analyze(mediaId: string, spec: AnalysisSpec, taskId: string): Promise<AnalysisResult>
    cancelAnalysis(taskId: string): Promise<void>
    /** Turns a finished mix into the sound of a compound clip. */
    compoundAudio(mediaId: string, mixId: string): Promise<{ audio: ConformedAudio; waveform: WaveformInfo }>
    ffmpegInfo(): Promise<FfmpegInfo>
    /** Absolute path of a File dropped from the OS (empty string if it has none). */
    pathForFile(file: File): string
    /** Subscribes to background job updates; returns an unsubscribe function. */
    onJob(listener: (update: MediaJobUpdate) => void): () => void
  }
}
