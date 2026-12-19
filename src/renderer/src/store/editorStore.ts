import { create } from 'zustand'
import type { SpeedPoint, AppliedEffect, AspectRatioId, Clip, Easing, Keyframe, MediaAsset, Marker, PropValue, Resolution, Sequence, Track } from '@shared/project'
import type { CutPoint } from '@shared/ai'
import type { RegionBox } from '@shared/analysis'
import { adjacentKeyframe, EASING_CURVES, KEYFRAME_EPS, keyframeIndexAt, upsertKeyframe, valueAt } from '@engine/keyframes'
import { getNum, type PropKey } from '@engine/properties'
import { newId } from '@engine/ids'
import { clipEnd, findFreeStart, minDuration, sequenceDuration, splitClip } from '@engine/timeline'
import { closeAllGaps, CUT_TOLERANCE, deleteGapAt, findPasteOffset, fixLinks, insertTime, leftNeighbor, rippleDeleteSync, shiftAfter, transitionTarget, type EditContext } from '@engine/edit'
import { snapToFrame } from '@engine/timecode'
import { sourceAt, withSpeed } from '@engine/speed'
import { parseCube } from '@engine/looks/cube'
import { registerLut, type LutInfo } from '@engine/looks/library'
import { fitTemplate, titleTemplate } from '@engine/text/templates'
import { checkLottie, registerLottie, type LottieData } from '@renderer/lib/stickers/lottie'
import { LIBRARY_CATEGORIES, type LibraryItem, type LibraryTabId } from '@renderer/lib/library'
import { createEmptySequence, makeClip, makeTrack, resolutionFor } from '@renderer/lib/clips'
import { placeSound } from '@renderer/features/audio'
import { closeCompound, wouldNestItself } from '@renderer/features/compound'
import { fillPlaceAt, startTemplate } from '@renderer/features/templates'
import { prefs, setPrefs, type CustomPreset } from '@renderer/lib/prefs'
import type { ImportFailure, MediaJobUpdate, ProxyPolicy } from '@shared/media'
import { assetFromImport, forgetUrls } from '@renderer/lib/media'
import { mediaInExports } from '@renderer/features/exports'
import { revealSection } from '@renderer/components/ui/reveal'
import { forgetMattes } from '@renderer/lib/playback/mattes'
import { releaseVideoSources } from '@renderer/lib/playback/videoSources'
import { audioEngine } from '@renderer/lib/playback/audioEngine'

/** The undoable part of the sequence. */
export type Snapshot = Pick<Sequence, 'masterVolume' | 'tracks' | 'clips' | 'markers' | 'aspect' | 'resolution'>

const snapshotOf = (seq: Sequence): Snapshot => ({ masterVolume: seq.masterVolume, tracks: seq.tracks, clips: seq.clips, markers: seq.markers, aspect: seq.aspect, resolution: seq.resolution })

export type PreviewQuality = 'full' | 'half' | 'quarter'
export type PreviewZoom = 'fit' | '50' | '100' | '200'
/** One end of a Pan & Zoom move: the clip's transform at the start or end. */
export interface PanZoomFrame {
  scale: number
  posX: number
  posY: number
}

/** A Lottie animation imported into the project. */
export interface ImportedSticker {
  id: string
  name: string
  data: LottieData
}

/** The timeline a compound clip was opened from, waiting to be returned to. */
export interface ParentTimeline {
  /** The compound that is open inside it. */
  assetId: string
  name: string
  sequence: Sequence
  past: Snapshot[]
  future: Snapshot[]
  selectedClipIds: string[]
  playhead: number
  inPoint: number | null
  outPoint: number | null
}

/** What the player is being used for besides moving clips. */
export type PlayerTool =
  /** Drawing the box around the object to follow (fractions of the clip's shown picture). */
  | { kind: 'track'; clipId: string; box: RegionBox; placed?: boolean }
  /** Adjusting a mask; `drawing` while a pen path is being laid down. */
  | { kind: 'mask'; clipId: string; drawing?: boolean }
  /** Picking the chroma key colour from the picture. */
  | { kind: 'key'; clipId: string }
  /** Clicking on the object to cut out, on the frame at source time `at`; `keep` is what the next click means. */
  | { kind: 'cut'; clipId: string; at: number; points: CutPoint[]; keep: boolean }

/** Something on a clip that is selected by itself; the clip is the one it belongs to. */
export type TimelineItem =
  /** The transition into the clip (no clip is selected with it). */
  | { kind: 'transition'; clipId: string }
  /** An applied effect or filter (its clip is selected too); `replacing` while the next preset picked takes its place. */
  | { kind: 'effect'; clipId: string; presetId: string; replacing?: boolean }

export type DialogId = 'split' | 'captions' | 'scenes' | 'highlight' | 'reframe' | 'speech' | 'rendered' | 'silence' | 'beats' | 'export' | 'shortcuts' | 'about' | 'preferences' | 'import-report' | 'relink'
export type MediaSort = 'name' | 'duration' | 'added' | 'type'
export type ToastTone = 'info' | 'success' | 'warning'

export interface Toast {
  id: string
  message: string
  tone: ToastTone
}

export interface PlaceOptions {
  /** Preferred track; falls back to automatic placement when missing or incompatible. */
  trackId?: string
  /** Timeline time in seconds; defaults to the playhead. */
  time?: number
}

/** Properties that belong to one clip's own content and are not stored in custom presets. */
const PERSONAL = ['text', 'wordTimes', 'cutPoints', 'enhanceFit', 'match', 'maskPath']
const HISTORY_LIMIT = 300
/** Consecutive edits with the same coalesce key inside this window share one undo step (slider drags). */
const COALESCE_MS = 800
export const MIN_PX_PER_SEC = 4
export const MAX_PX_PER_SEC = 400
const DEFAULT_TITLE_SECONDS = 5

const PREF_PROXY_POLICY = 'filmflora.pref.proxyPolicy'
const PREF_USE_PROXIES = 'filmflora.pref.useProxies'
const PREF_GPU_PREVIEW = 'filmflora.pref.gpuPreview'
const PROXY_POLICIES: ProxyPolicy[] = ['off', 'above-720p', 'above-1080p', 'above-4k']

function readPref<T>(key: string, fallback: T, valid: (v: unknown) => boolean): T {
  try {
    const raw = localStorage.getItem(key)
    if (raw === null) return fallback
    const v = JSON.parse(raw) as unknown
    return valid(v) ? (v as T) : fallback
  } catch {
    return fallback
  }
}

function writePref(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage full or unavailable: preference just won't persist */
  }
}

/** Tells the main process to stop jobs for, and forget, media that is leaving the project. */
function releaseMedia(media: MediaAsset[]): void {
  const busy = mediaInExports()
  const real = media.filter((m) => (m.path || m.compound) && !busy.has(m.id))
  if (real.length === 0) return
  const ids = real.map((m) => m.id)
  releaseVideoSources(ids)
  forgetMattes(ids)
  audioEngine.forget(real.flatMap((m) => (m.audio ? [m.audio.url] : [])))
  forgetUrls(real.flatMap((m) => [m.url, m.thumbUrl, m.filmstrip?.url, m.waveform?.url, m.audio?.url, m.proxy?.url]))
  void window.filmflora?.media.remove(ids).catch(() => undefined)
}

/** What opening a project file or template puts into the editor. */
export type LoadedProject = Pick<EditorState, 'sequence' | 'media' | 'mediaFolders' | 'dirty'> & { name: string; luts: LutInfo[]; stickers: ImportedSticker[] }

export interface EditorState {
  screen: 'welcome' | 'editor'
  projectName: string
  dirty: boolean
  /** Goes up whenever another project takes over, so late work can tell that its project is gone. */
  session: number
  sequence: Sequence
  media: MediaAsset[]
  /** Media folders of the project (folders may be empty). */
  mediaFolders: string[]
  /** Number of files currently being probed by an import. */
  importing: number
  /** Files rejected by the last import, shown in the import report dialog. */
  importFailures: ImportFailure[]
  /** App preference: when to create proxies automatically. */
  proxyPolicy: ProxyPolicy
  /** App preference: preview decodes proxies instead of originals when available. */
  useProxies: boolean
  /** Use the WebGL2 (GPU) preview compositor; off = Canvas 2D (CPU) at reduced quality. */
  gpuPreview: boolean

  // Playback
  playhead: number
  playing: boolean
  playRate: number
  loop: boolean
  volume: number
  muted: boolean
  previewQuality: PreviewQuality
  previewZoom: PreviewZoom
  showGrid: boolean
  showSafeAreas: boolean
  inPoint: number | null
  outPoint: number | null

  // Timeline UI
  pxPerSec: number
  snapping: boolean
  ripple: boolean
  linkedSelection: boolean
  selectedClipIds: string[]
  selectedItem: TimelineItem | null
  clipboard: Clip[]
  /** Time of the snap line shown while dragging, or null. */
  snapIndicator: number | null
  /** Sequence state when the current drag gesture began (null when not dragging). */
  gestureStart: Snapshot | null

  // Panels
  libraryTab: LibraryTabId
  libraryCategory: Record<LibraryTabId, string>
  librarySearch: Partial<Record<LibraryTabId, string>>
  mediaView: 'grid' | 'list'
  mediaSort: MediaSort
  inspectorTab: string
  /** Clip whose crop is being edited with handles in the player (Crop & Zoom), or null. */
  cropClipId: string | null
  playerTool: PlayerTool | null
  /** The file made by "Render preview". */
  renderedPreview: string | null
  /** Clip whose transparency is shown as black and white, or null. */
  matteId: string | null
  compare: number | null
  importedLuts: LutInfo[]
  importedStickers: ImportedSticker[]
  /** Title whose text is being edited in place in the player, or null. */
  editingTextId: string | null
  dialog: DialogId | null
  toasts: Toast[]
  layoutNonce: number

  // History
  past: Snapshot[]
  future: Snapshot[]
  lastCommit: { key: string | null; at: number }
  /** Timelines above the one being edited (outermost first); not empty while a compound clip is open. */
  parents: ParentTimeline[]

  // ---- actions
  /**
   * Applies an undoable edit (features outside the store build on this).
   * Edits sharing `coalesceKey` in quick succession merge into one undo step;
   * `amend` folds the edit into the previous step.
   */
  edit(mutate: (seq: Sequence, state: EditorState) => Partial<Snapshot> | null, coalesceKey?: string, amend?: boolean): void
  newProject(aspect: AspectRatioId, custom?: Resolution): void
  /** Replaces everything with an opened project. */
  loadProject(p: LoadedProject): void
  goToWelcome(): void
  setProjectName(name: string): void

  /** Context for the pure edit operations in @engine/edit, built from the current state. */
  editContext(): EditContext
  /** Starts a drag gesture: live updates are not recorded until endGesture (one undo step). */
  beginGesture(): void
  updateGesture(clips: Clip[], snapAt?: number | null): void
  endGesture(): void
  cancelGesture(): void
  deleteGap(trackId: string, time: number): void
  closeGaps(): void
  setTransitionDuration(clipId: string, duration: number): void
  setAspect(aspect: AspectRatioId, custom?: Resolution): void

  play(): void
  pause(): void
  togglePlay(): void
  shuttle(direction: 1 | -1): void
  seek(time: number): void
  stepFrames(frames: number): void
  stop(): void
  setLoop(loop: boolean): void
  setVolume(volume: number): void
  toggleMute(): void
  setPreviewQuality(q: PreviewQuality): void
  setPreviewZoom(z: PreviewZoom): void
  toggleGrid(): void
  toggleSafeAreas(): void
  markIn(): void
  markOut(): void
  clearInOut(): void

  setPxPerSec(px: number): void
  zoomBy(factor: number): void
  /** Width of the visible timeline lane area, reported by the timeline view. */
  timelineViewportPx: number
  setTimelineViewport(px: number): void
  fitTimeline(): void
  toggleSnapping(): void
  toggleRipple(): void
  toggleLinkedSelection(): void

  selectClip(id: string, mode?: 'replace' | 'toggle' | 'add'): void
  selectClips(ids: string[]): void
  selectAll(): void
  clearSelection(): void
  selectItem(item: TimelineItem | null): void

  placeLibraryItem(item: LibraryItem, opts?: PlaceOptions): void
  placeMediaAsset(asset: MediaAsset, opts?: PlaceOptions): void

  /** Imports media from a picker ('files' / 'folder') or from explicit paths (OS drag-and-drop). */
  importMedia(source: 'files' | 'folder' | string[], opts?: { folder?: string; place?: PlaceOptions; quiet?: boolean; session?: number }): Promise<MediaAsset[]>
  applyMediaJob(update: MediaJobUpdate): void
  removeMedia(ids: string[]): void
  createProxy(id: string): void
  deleteProxy(id: string): void
  revealMedia(id: string): void
  createMediaFolder(name: string): string | null
  moveMediaToFolder(ids: string[], folder: string): void
  setProxyPolicy(policy: ProxyPolicy): void
  setUseProxies(on: boolean): void
  setGpuPreview(on: boolean): void
  applyEffectToClip(clipId: string, item: LibraryItem): void
  /** Puts another preset in the place of an applied one. */
  replaceEffect(clipId: string, presetId: string, item: LibraryItem): void
  removeEffect(clipId: string, presetId: string): void
  /** Switches an applied effect off or on, keeping its settings. */
  toggleEffect(clipId: string, presetId: string): void
  /** Moves an applied effect earlier (−1) or later (1) in the processing order. */
  moveEffect(clipId: string, presetId: string, dir: -1 | 1): void
  setTransition(clipId: string, item: LibraryItem): void
  setTransitionEasing(clipId: string, easing: Easing): void
  removeTransition(clipId: string): void
  /** Reads a .cube file and adds it to the project's LUTs. Resolves to its id, or null if it isn't valid. */
  importLut(file: File): Promise<string | null>
  /** Reads a Lottie .json file and adds it to the project's stickers. Resolves to its id, or null if it isn't valid. */
  importSticker(file: File): Promise<string | null>
  /** Starts or ends editing a title's text in the player. */
  editText(clipId: string | null): void
  /** Before/after split view: position of the divider (0..1), or null when off. */
  setCompare(split: number | null): void

  deleteSelected(ripple?: boolean): void
  splitAtPlayhead(): void
  copySelection(): void
  cutSelection(): void
  paste(): void
  toggleReverse(): void
  toggleClipMute(): void
  freezeFrame(): void
  detachAudio(): void
  setClipSpeed(clipId: string, speed: number): void
  /** Sets a speed ramp (null removes it). Linked sound follows. */
  setClipRamp(clipId: string, ramp: SpeedPoint[] | null): void
  setClipProp(clipId: string, key: string, value: PropValue): void
  /** Sets several props in one undo step; edits sharing `coalesceKey` merge while dragging. */
  setClipProps(clipId: string, values: Record<string, PropValue>, coalesceKey?: string): void
  resetClipProps(clipId: string, keys: string[]): void
  /** Adds a keyframe at the playhead, or removes the one there (the ◇ button). */
  toggleKeyframe(clipId: string, key: string): void
  /** Removes every keyframe of `key`; the property keeps its value at the playhead. */
  clearKeyframes(clipId: string, key: string): void
  /** Moves a keyframe to clip-local time `t` (coalesces while dragging). */
  moveKeyframe(clipId: string, key: string, kfId: string, t: number): void
  updateKeyframe(clipId: string, key: string, kfId: string, patch: Partial<Pick<Keyframe, 'v' | 'easing' | 'bezier'>>, coalesceKey?: string): void
  deleteKeyframe(clipId: string, key: string, kfId: string): void
  /** Moves the playhead to the previous/next keyframe of the clip (of `key`, or of any property). */
  jumpToKeyframe(clipId: string, dir: -1 | 1, key?: string): void
  /** Writes keyframes for a Pan & Zoom (Ken Burns) move from `from` to `to` over the whole clip. */
  applyPanZoom(clipId: string, from: PanZoomFrame, to: PanZoomFrame, easing: Easing): void
  saveCustomPreset(clipId: string): void
  applyCustomPreset(clipId: string, preset: CustomPreset): void

  addTrack(kind: Track['kind']): void
  deleteTrack(trackId: string): void
  toggleTrackFlag(trackId: string, flag: 'locked' | 'hidden' | 'muted'): void
  cycleTrackHeight(trackId: string): void
  renameTrack(trackId: string, name: string): void

  addMarker(): void
  removeMarker(id: string): void

  undo(): void
  redo(): void
  /** Goes to a state of the history: 0 = the oldest, past.length = now. */
  jumpHistory(index: number): void

  setLibraryTab(tab: LibraryTabId): void
  setLibraryCategory(tab: LibraryTabId, category: string): void
  setLibrarySearch(tab: LibraryTabId, q: string): void
  setMediaView(v: 'grid' | 'list'): void
  setMediaSort(s: MediaSort): void
  setInspectorTab(tab: string): void
  openInspectorTab(tab: string): void
  /** Crop & Zoom: edit the selected clip's crop with handles in the player. */
  startCrop(): void
  endCrop(): void
  setPlayerTool(tool: PlayerTool | null): void
  setMatte(clipId: string | null): void
  openDialog(d: DialogId): void
  closeDialog(): void
  pushToast(message: string, tone?: ToastTone): void
  dismissToast(id: string): void
  resetLayout(): void
}

const defaultCategories = (): Record<LibraryTabId, string> =>
  Object.fromEntries(Object.entries(LIBRARY_CATEGORIES).map(([k, v]) => [k, v[0]])) as Record<LibraryTabId, string>

/** State reset whenever a different project is opened. */
const freshTimelineState = (sequence: Sequence) => ({
  sequence,
  dirty: false,
  playhead: 0,
  playing: false,
  playRate: 1,
  inPoint: null,
  outPoint: null,
  selectedClipIds: [] as string[],
  selectedItem: null as TimelineItem | null,
  clipboard: [] as Clip[],
  snapIndicator: null as number | null,
  gestureStart: null as Snapshot | null,
  past: [] as Snapshot[],
  future: [] as Snapshot[],
  lastCommit: { key: null, at: 0 },
  parents: [] as ParentTimeline[],
  cropClipId: null as string | null,
  playerTool: null as PlayerTool | null,
  renderedPreview: null as string | null,
  matteId: null as string | null,
  editingTextId: null as string | null
})

const trackOf = (seq: Sequence, id: string | undefined): Track | undefined => seq.tracks.find((t) => t.id === id)

/** Expands a selection with linked partners when linked selection is on. */
function withLinked(seq: Sequence, ids: Iterable<string>, linked: boolean): Set<string> {
  const out = new Set(ids)
  if (!linked) return out
  for (const c of seq.clips) if (out.has(c.id) && c.linkedId) out.add(c.linkedId)
  return out
}

/**
 * Chooses a track for a new clip at `time`. Visual clips try tracks from the
 * bottom of the stack upward, audio from the top downward; the first track
 * where the clip fits at exactly `time` wins, otherwise a new track is made.
 * Titles and stickers (`above`) only take tracks over the pictures they would
 * otherwise be hidden behind.
 */
function autoTrack(tracks: Track[], clips: Clip[], kind: Track['kind'], time: number, duration: number, above = false): { tracks: Track[]; trackId: string } {
  const covering = above
    ? tracks.findIndex((t) => t.kind === 'video' && !t.hidden && clips.some((c) => c.trackId === t.id && (c.kind === 'video' || c.kind === 'image') && c.start < time + duration - 1e-6 && clipEnd(c) > time + 1e-6))
    : -1
  const ofKind = tracks.filter((t, i) => t.kind === kind && !t.locked && (covering < 0 || i < covering))
  const ordered = kind === 'video' ? [...ofKind].reverse() : ofKind
  const fit = ordered.find((t) => Math.abs(findFreeStart(clips, t.id, time, duration) - time) < 1e-6)
  if (fit) return { tracks, trackId: fit.id }
  const count = tracks.filter((t) => t.kind === kind).length
  const track = makeTrack(kind, count + 1)
  return { tracks: kind === 'video' ? [track, ...tracks] : [...tracks, track], trackId: track.id }
}

export const useEditor = create<EditorState>()((set, get) => {
  /**
   * Applies an undoable edit. `mutate` returns the changed parts of the
   * snapshot, or null for a no-op (nothing is recorded).
   */
  const commit: EditorState['edit'] = (mutate, coalesceKey, amend = false) => {
    set((state) => {
      const changes = mutate(state.sequence, state)
      if (!changes) return {}
      const seq = state.sequence
      const snap = snapshotOf(seq)
      const now = performance.now()
      const coalesce = amend || (!!coalesceKey && state.lastCommit.key === coalesceKey && now - state.lastCommit.at < COALESCE_MS)
      const sequence = { ...seq, ...changes }
      const alive = new Set(sequence.clips.map((c) => c.id))
      return {
        sequence,
        past: coalesce ? state.past : [...state.past.slice(-(HISTORY_LIMIT - 1)), snap],
        future: [],
        lastCommit: { key: coalesceKey ?? null, at: now },
        dirty: true,
        selectedClipIds: state.selectedClipIds.filter((id) => alive.has(id))
      }
    })
  }

  const updateClip = (clips: Clip[], id: string, fn: (c: Clip) => Clip): Clip[] => clips.map((c) => (c.id === id ? fn(c) : c))

  /** The playhead in clip-local time, clamped into the clip. */
  const localPlayhead = (state: EditorState, c: Clip): number => Math.min(c.duration, Math.max(0, state.playhead - c.start))
  /** Edits within half a frame of an existing keyframe change that keyframe. */
  const kfTolerance = (state: EditorState): number => 0.5 / state.sequence.fps

  /**
   * Applies property values to a clip. A numeric property that is keyframed
   * gets a keyframe at the playhead (as in every keyframe-based editor);
   * anything else is set directly.
   */
  const withProps = (state: EditorState, c: Clip, values: Record<string, PropValue>): Clip => {
    let props: Record<string, PropValue> | null = null
    let keyframes: Record<string, Keyframe[]> | null = null
    for (const [k, v] of Object.entries(values)) {
      const kfs = c.keyframes[k]
      if (typeof v === 'number' && kfs && kfs.length > 0) {
        keyframes ??= { ...c.keyframes }
        keyframes[k] = upsertKeyframe(kfs, localPlayhead(state, c), v, () => newId('kf'), kfTolerance(state))
      } else {
        props ??= { ...c.props }
        props[k] = v
      }
    }
    return { ...c, ...(props ? { props } : {}), ...(keyframes ? { keyframes } : {}) }
  }
  const propsUnchanged = (state: EditorState, c: Clip, values: Record<string, PropValue>): boolean =>
    Object.entries(values).every(([k, v]) => {
      const kfs = c.keyframes[k]
      if (typeof v === 'number' && kfs && kfs.length > 0) {
        const i = keyframeIndexAt(kfs, localPlayhead(state, c), kfTolerance(state))
        return i >= 0 && kfs[i].v === v
      }
      return c.props[k] === v
    })

  /** Edits one keyframe list; an emptied list removes the animation and keeps `fallback` as the value. */
  const editKeyframes = (clipId: string, key: string, fn: (kfs: Keyframe[], c: Clip, state: EditorState) => Keyframe[] | null, coalesceKey?: string): void =>
    commit((seq, state) => {
      const c = seq.clips.find((x) => x.id === clipId)
      if (!c) return null
      const before = c.keyframes[key] ?? []
      const next = fn(before, c, state)
      if (!next) return null
      const keyframes = { ...c.keyframes }
      const props = { ...c.props }
      if (next.length === 0) {
        delete keyframes[key]
        if (before.length) props[key] = valueAt(before, localPlayhead(state, c))
      } else keyframes[key] = [...next].sort((a, b) => a.t - b.t)
      return { clips: updateClip(seq.clips, clipId, () => ({ ...c, props, keyframes })) }
    }, coalesceKey)

  /** Changes a clip's speed (and its linked sound's); clips after it shift with the new length. */
  const retime = (clipId: string, to: { speed: number } | { ramp: SpeedPoint[] }): void =>
    commit((seq) => {
      const clip = seq.clips.find((c) => c.id === clipId)
      if (!clip || ('speed' in to && !clip.ramp && clip.speed === to.speed)) return null
      const group = new Set([clip.id, ...(clip.linkedId ? [clip.linkedId] : [])])
      const delta = withSpeed(clip, to).duration - clip.duration
      const end = clipEnd(clip)
      const touched = new Set(seq.clips.filter((c) => group.has(c.id)).map((c) => c.trackId))
      const shifted = shiftAfter(seq.clips, touched, end, delta)
      return { clips: shifted.map((c) => (group.has(c.id) ? withSpeed(c, to) : c)) }
    }, `speed:${clipId}`)

  const isLocked = (seq: Sequence, clip: Clip): boolean => !!trackOf(seq, clip.trackId)?.locked

  /**
   * Where something placed at `time` really starts: on a frame, or exactly on a
   * clip edge less than a frame away. (Media rarely lasts a whole number of
   * frames; rounding would leave a sliver of a gap, or an overlap that sends
   * the new clip to another track.)
   */
  const placeTime = (seq: Sequence, time: number): number => {
    const tolerance = 1 / seq.fps
    let best = snapToFrame(time, seq.fps)
    let dist = tolerance
    for (const c of seq.clips)
      for (const edge of [c.start, clipEnd(c)]) {
        const d = Math.abs(edge - time)
        if (d < dist) [best, dist] = [edge, d]
      }
    return best
  }

  /** Selected clips that live on unlocked tracks. */
  const editableSelection = (state: EditorState): Clip[] => {
    const ids = new Set(state.selectedClipIds)
    return state.sequence.clips.filter((c) => ids.has(c.id) && !trackOf(state.sequence, c.trackId)?.locked)
  }

  const addVisual = (base: Omit<Parameters<typeof makeClip>[0], 'trackId' | 'start'>, opts: PlaceOptions | undefined, withAudio?: { name: string; mediaId?: string; hue: number }) => {
    const state = get()
    const time = placeTime(state.sequence, opts?.time ?? state.playhead)
    let createdId = ''
    commit((seq) => {
      let tracks = seq.tracks
      let trackId = opts?.trackId
      const preferred = trackOf(seq, trackId)
      let start = time
      if (preferred && preferred.kind === 'video' && !preferred.locked) {
        start = findFreeStart(seq.clips, preferred.id, time, base.duration)
      } else {
        const r = autoTrack(tracks, seq.clips, 'video', time, base.duration, base.kind === 'title' || base.kind === 'sticker')
        tracks = r.tracks
        trackId = r.trackId
      }
      const clip = makeClip({ ...base, trackId: trackId!, start })
      createdId = clip.id
      const clips = [...seq.clips, clip]
      if (withAudio) {
        const r = autoTrack(tracks, clips, 'audio', start, base.duration)
        tracks = r.tracks
        const audio = makeClip({ trackId: r.trackId, kind: 'audio', name: withAudio.name, mediaId: withAudio.mediaId, start, duration: base.duration, hue: withAudio.hue, linkedId: clip.id })
        clip.linkedId = audio.id
        clips.push(audio)
      }
      return { tracks, clips }
    })
    if (createdId) set({ selectedClipIds: [createdId] })
  }

  const addAudio = (base: Omit<Parameters<typeof makeClip>[0], 'trackId' | 'start' | 'kind'>, opts: PlaceOptions | undefined) => {
    const state = get()
    const time = placeTime(state.sequence, opts?.time ?? state.playhead)
    let createdId = ''
    commit((seq) => {
      let tracks = seq.tracks
      let trackId = opts?.trackId
      const preferred = trackOf(seq, trackId)
      let start = time
      if (preferred && preferred.kind === 'audio' && !preferred.locked) {
        start = findFreeStart(seq.clips, preferred.id, time, base.duration)
      } else {
        const r = autoTrack(tracks, seq.clips, 'audio', time, base.duration)
        tracks = r.tracks
        trackId = r.trackId
      }
      const clip = makeClip({ ...base, kind: 'audio', trackId: trackId!, start })
      createdId = clip.id
      return { tracks, clips: [...seq.clips, clip] }
    })
    if (createdId) set({ selectedClipIds: [createdId] })
  }

  const effectFromItem = (item: LibraryItem): AppliedEffect => ({
    presetId: item.presetId ?? item.id,
    name: item.name,
    category: item.kind === 'filter' ? 'filter' : 'effect'
  })
  /** The clip without the settings (values and keyframes) of one applied preset. */
  const withoutParams = (c: Clip, prefix: string): Clip => {
    const keep = <T,>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith(prefix)))
    return { ...c, props: keep(c.props), keyframes: keep(c.keyframes) }
  }

  return {
    screen: 'welcome',
    projectName: 'Untitled Project',
    media: [],
    mediaFolders: [],
    session: 0,
    importing: 0,
    importFailures: [],
    proxyPolicy: readPref<ProxyPolicy>(PREF_PROXY_POLICY, 'above-1080p', (v) => PROXY_POLICIES.includes(v as ProxyPolicy)),
    useProxies: readPref<boolean>(PREF_USE_PROXIES, true, (v) => typeof v === 'boolean'),
    gpuPreview: readPref<boolean>(PREF_GPU_PREVIEW, true, (v) => typeof v === 'boolean'),
    ...freshTimelineState(createEmptySequence()),
    loop: false,
    volume: 0.8,
    muted: false,
    previewQuality: 'full',
    previewZoom: 'fit',
    showGrid: false,
    showSafeAreas: false,
    pxPerSec: 40,
    snapping: true,
    ripple: false,
    linkedSelection: true,
    libraryTab: 'media',
    libraryCategory: defaultCategories(),
    librarySearch: {},
    mediaView: 'grid',
    mediaSort: 'added',
    inspectorTab: '',
    compare: null,
    importedLuts: [],
    importedStickers: [],
    edit: commit,
    dialog: null,
    toasts: [],
    layoutNonce: 0,

    // ------------------------------------------------------------ project
    newProject: (aspect, custom) => {
      releaseMedia(get().media)
      set({ session: get().session + 1, screen: 'editor', projectName: 'Untitled Project', media: [], mediaFolders: [], importedLuts: [], importedStickers: [], ...freshTimelineState(createEmptySequence(aspect, custom)), pxPerSec: 40 })
    },
    loadProject: ({ name, sequence, media, mediaFolders, luts, stickers, dirty }) => {
      releaseMedia(get().media)
      set({
        session: get().session + 1,
        screen: 'editor',
        projectName: name,
        media,
        mediaFolders,
        importedLuts: luts,
        importedStickers: stickers,
        ...freshTimelineState(sequence),
        dirty,
        dialog: null
      })
    },
    goToWelcome: () => {
      closeCompound(0)
      releaseMedia(get().media)
      set({ session: get().session + 1, screen: 'welcome', media: [], mediaFolders: [], importedLuts: [], importedStickers: [], ...freshTimelineState(createEmptySequence()), dialog: null })
    },
    setProjectName: (name) => {
      const next = name.trim() || 'Untitled Project'
      if (next !== get().projectName) set({ projectName: next, dirty: true })
    },

    // ------------------------------------------------------------ gestures & edit engine
    editContext: () => {
      const s = get()
      const durations = new Map(s.media.map((m) => [m.id, m.type === 'image' ? undefined : m.duration]))
      return {
        tracks: s.sequence.tracks,
        clips: s.sequence.clips,
        fps: s.sequence.fps,
        mediaDuration: (c) => (c.mediaId ? durations.get(c.mediaId) : undefined),
        newId: () => newId('clip')
      }
    },
    beginGesture: () => set((s) => ({ gestureStart: s.gestureStart ?? snapshotOf(s.sequence), playing: false })),
    updateGesture: (clips, snapAt = null) => {
      if (!get().gestureStart) return
      set((s) => ({ sequence: { ...s.sequence, clips }, snapIndicator: snapAt }))
    },
    endGesture: () =>
      set((s) => {
        const start = s.gestureStart
        if (!start) return { snapIndicator: null }
        const changed = start.clips !== s.sequence.clips || start.tracks !== s.sequence.tracks
        const alive = new Set(s.sequence.clips.map((c) => c.id))
        return {
          gestureStart: null,
          snapIndicator: null,
          ...(changed
            ? {
                past: [...s.past.slice(-(HISTORY_LIMIT - 1)), start],
                future: [],
                dirty: true,
                lastCommit: { key: null, at: 0 },
                selectedClipIds: s.selectedClipIds.filter((id) => alive.has(id))
              }
            : {})
        }
      }),
    cancelGesture: () =>
      set((s) => (s.gestureStart ? { sequence: { ...s.sequence, ...s.gestureStart }, gestureStart: null, snapIndicator: null } : {})),
    deleteGap: (trackId, time) => {
      let removed = 0
      commit((seq) => {
        const unlocked = new Set(seq.tracks.filter((t) => !t.locked).map((t) => t.id))
        const r = deleteGapAt(seq.clips, unlocked, trackId, time)
        removed = r.applied
        return r.applied > 0 ? { clips: r.clips } : null
      })
      if (removed === 0) get().pushToast("This gap can't be closed without moving other tracks out of sync.", 'warning')
    },
    closeGaps: () => {
      let removed = 0
      commit((seq) => {
        const unlocked = new Set(seq.tracks.filter((t) => !t.locked).map((t) => t.id))
        const r = closeAllGaps(seq.clips, unlocked)
        removed = r.applied
        return r.applied > 0 ? { clips: r.clips } : null
      })
      get().pushToast(removed > 0 ? `Closed gaps (${removed.toFixed(2)} s removed).` : 'There are no gaps to close.', removed > 0 ? 'success' : 'info')
    },
    setTransitionDuration: (clipId, duration) =>
      commit((seq) => {
        const clip = seq.clips.find((c) => c.id === clipId)
        if (!clip?.transitionIn) return null
        const d = Math.min(clip.duration / 2, Math.max(minDuration(seq.fps) * 2, duration))
        if (Math.abs(d - clip.transitionIn.duration) < 1e-6) return null
        return { clips: updateClip(seq.clips, clipId, (c) => ({ ...c, transitionIn: { ...c.transitionIn!, duration: d } })) }
      }, `transition:${clipId}`),
    setAspect: (aspect, custom) =>
      commit((seq) => {
        const resolution = resolutionFor(aspect, custom)
        if (seq.aspect === aspect && seq.resolution.width === resolution.width && seq.resolution.height === resolution.height) return null
        return { aspect, resolution }
      }),

    // ------------------------------------------------------------ playback
    play: () => {
      const s = get()
      const end = sequenceDuration(s.sequence)
      if (end <= 0) return
      // Restart from the beginning (or the in point) when parked at the end.
      if (s.playhead >= (s.outPoint ?? end) - 1e-3) set({ playhead: s.inPoint ?? 0 })
      set({ playing: true, playRate: 1 })
    },
    pause: () => set({ playing: false, playRate: 1 }),
    togglePlay: () => (get().playing ? get().pause() : get().play()),
    shuttle: (direction) =>
      set((s) => {
        const sameDir = s.playing && Math.sign(s.playRate) === direction
        const rate = sameDir ? Math.min(8, Math.abs(s.playRate) * 2) * direction : direction
        return { playing: true, playRate: rate }
      }),
    seek: (time) =>
      set((s) => {
        const max = Math.max(sequenceDuration(s.sequence), 0)
        return { playhead: Math.min(Math.max(0, time), max) }
      }),
    stepFrames: (frames) => {
      const s = get()
      s.pause()
      s.seek(snapToFrame(s.playhead, s.sequence.fps) + frames / Math.round(s.sequence.fps))
    },
    stop: () => set((s) => ({ playing: false, playRate: 1, playhead: s.inPoint ?? 0 })),
    setLoop: (loop) => set({ loop }),
    setVolume: (volume) => set({ volume: Math.min(1, Math.max(0, volume)), muted: false }),
    toggleMute: () => set((s) => ({ muted: !s.muted })),
    setPreviewQuality: (previewQuality) => set({ previewQuality }),
    setPreviewZoom: (previewZoom) => set({ previewZoom }),
    toggleGrid: () => set((s) => ({ showGrid: !s.showGrid })),
    toggleSafeAreas: () => set((s) => ({ showSafeAreas: !s.showSafeAreas })),
    markIn: () =>
      set((s) => {
        const t = snapToFrame(s.playhead, s.sequence.fps)
        return { inPoint: t, outPoint: s.outPoint !== null && s.outPoint <= t ? null : s.outPoint }
      }),
    markOut: () =>
      set((s) => {
        const t = snapToFrame(s.playhead, s.sequence.fps)
        return { outPoint: t, inPoint: s.inPoint !== null && s.inPoint >= t ? null : s.inPoint }
      }),
    clearInOut: () => set({ inPoint: null, outPoint: null }),

    // ------------------------------------------------------------ timeline view
    setPxPerSec: (px) => set({ pxPerSec: Math.min(MAX_PX_PER_SEC, Math.max(MIN_PX_PER_SEC, px)) }),
    zoomBy: (factor) => get().setPxPerSec(get().pxPerSec * factor),
    timelineViewportPx: 800,
    setTimelineViewport: (px) => set({ timelineViewportPx: Math.max(100, px) }),
    fitTimeline: () => {
      const dur = Math.max(sequenceDuration(get().sequence), 10)
      get().setPxPerSec((get().timelineViewportPx * 0.94) / dur)
    },
    toggleSnapping: () => set((s) => ({ snapping: !s.snapping })),
    toggleRipple: () => set((s) => ({ ripple: !s.ripple })),
    toggleLinkedSelection: () => set((s) => ({ linkedSelection: !s.linkedSelection })),

    // ------------------------------------------------------------ selection
    selectClip: (id, mode = 'replace') =>
      set((s) => {
        const clip = s.sequence.clips.find((c) => c.id === id)
        if (!clip || trackOf(s.sequence, clip.trackId)?.locked) return {}
        const group = withLinked(s.sequence, [id], s.linkedSelection)
        const current = new Set(s.selectedClipIds)
        if (mode === 'replace') return { selectedClipIds: [...group], selectedItem: null }
        if (mode === 'toggle' && current.has(id)) {
          group.forEach((g) => current.delete(g))
          return { selectedClipIds: [...current], selectedItem: null }
        }
        group.forEach((g) => current.add(g))
        return { selectedClipIds: [...current], selectedItem: null }
      }),
    selectClips: (ids) => set((s) => ({ selectedClipIds: [...withLinked(s.sequence, ids, s.linkedSelection)], selectedItem: null })),
    selectAll: () =>
      set((s) => ({ selectedClipIds: s.sequence.clips.filter((c) => !trackOf(s.sequence, c.trackId)?.locked).map((c) => c.id), selectedItem: null })),
    clearSelection: () => set({ selectedClipIds: [], selectedItem: null }),
    selectItem: (item) =>
      set((s) => {
        const clip = item && s.sequence.clips.find((c) => c.id === item.clipId)
        if (!item || !clip || isLocked(s.sequence, clip)) return { selectedItem: null }
        if (item.kind === 'transition') return clip.transitionIn ? { selectedItem: item, selectedClipIds: [] } : { selectedItem: null }
        // The effect's clip is selected with it, so that the Inspector shows its settings.
        return { selectedItem: item, selectedClipIds: [...withLinked(s.sequence, [clip.id], s.linkedSelection)] }
      }),

    // ------------------------------------------------------------ adding content
    placeLibraryItem: (item, opts) => {
      const s = get()
      switch (item.kind) {
        case 'video':
        case 'image':
          addVisual({ kind: item.kind, name: item.name, duration: item.kind === 'image' ? prefs().stillSeconds : (item.duration ?? 5), hue: item.hue, glyph: item.glyph }, opts)
          return
        case 'audio':
          void placeSound(item, opts)
          return
        case 'title':
          addVisual(
            {
              kind: 'title',
              name: item.name,
              duration: item.duration ?? DEFAULT_TITLE_SECONDS,
              hue: 275,
              props: fitTemplate(titleTemplate(item.presetId)?.props ?? {}, s.sequence.resolution.width, s.sequence.resolution.height) as Record<string, PropValue>
            },
            opts
          )
          return
        case 'sticker':
          addVisual({ kind: 'sticker', name: item.name, duration: item.duration ?? 4, hue: item.hue, glyph: item.glyph, props: { scale: 60 } }, opts)
          return
        case 'transition':
        case 'effect':
        case 'filter': {
          const active = selectActiveItem(s)
          if (active?.kind === 'transition' && item.kind === 'transition') {
            s.setTransition(active.clipId, item)
            return
          }
          if (active?.kind === 'effect' && active.replacing && item.kind !== 'transition') {
            s.replaceEffect(active.clipId, active.presetId, item)
            return
          }
          let targets = editableSelection(s).filter((c) => c.kind !== 'audio')
          if (item.kind === 'transition') {
            // Aim at the cuts the selection touches; clips standing alone get it at their start.
            const { clips } = s.sequence
            const aimed = targets.map((c) => transitionTarget(clips, c, c.start))
            const cuts = aimed.filter((c) => leftNeighbor(clips, c, CUT_TOLERANCE))
            targets = [...new Set(cuts.length > 0 ? cuts : aimed)]
          }
          if (targets.length === 0) {
            s.pushToast(`Select a video clip first, or drag "${item.name}" onto one.`, 'warning')
            return
          }
          targets.forEach((c) => (item.kind === 'transition' ? s.setTransition(c.id, item) : s.applyEffectToClip(c.id, item)))
          return
        }
        case 'template':
          void startTemplate(item.presetId)
          return
        case 'ai':
          if (item.glyph === 'silence') s.openDialog('silence')
          else if (item.glyph === 'beat') s.openDialog('beats')
          else if (item.glyph === 'denoise') {
            const clip = editableSelection(s).find((c) => c.kind === 'audio')
            if (!clip) {
              s.pushToast('Select an audio clip on the timeline first.', 'warning')
              return
            }
            s.setClipProp(clip.id, 'denoise', true)
            set({ inspectorTab: 'audio' })
          } else if (item.glyph === 'portrait' || item.glyph === 'cutout') {
            const clip = editableSelection(s).find((c) => c.kind === 'video' && s.media.find((m) => m.id === c.mediaId)?.url)
            if (!clip) {
              s.pushToast('Select an imported video clip on the timeline first.', 'warning')
              return
            }
            set({ inspectorTab: 'video' })
            revealSection(item.glyph === 'portrait' ? 'AI Portrait' : 'Smart Cutout')
          } else {
            const dialogs: Record<string, DialogId> = { scene: 'scenes', highlight: 'highlight', reframe: 'reframe', captions: 'captions', tts: 'speech' }
            const id = dialogs[item.glyph ?? '']
            if (id) s.openDialog(id)
          }
          return
      }
    },
    placeMediaAsset: (asset, opts) => {
      if (wouldNestItself(asset)) {
        get().pushToast(`"${asset.name}" can't be placed inside itself.`, 'warning')
        return
      }
      if (fillPlaceAt(asset, opts?.trackId, opts?.time)) return
      if (asset.type === 'audio') {
        addAudio({ name: asset.name, mediaId: asset.id, duration: asset.duration, hue: asset.hue }, opts)
        return
      }
      addVisual(
        { kind: asset.type === 'image' ? 'image' : 'video', name: asset.name, mediaId: asset.id, duration: asset.type === 'image' && !asset.animated ? prefs().stillSeconds : asset.duration, hue: asset.hue },
        opts,
        asset.type === 'video' && asset.hasAudio ? { name: asset.name, mediaId: asset.id, hue: asset.hue } : undefined
      )
    },
    // ------------------------------------------------------------ media import
    importMedia: async (source, opts = {}) => {
      const api = window.filmflora?.media
      if (!api) {
        get().pushToast('Importing media requires the FilmFlora desktop app.', 'warning')
        return []
      }
      // Files belong to the project they were asked for in, not to one opened in the meantime.
      const session = opts.session ?? get().session
      const left = () => get().session !== session
      let folder = opts.folder ?? ''
      let paths: string[]
      try {
        if (source === 'files' || source === 'folder') {
          const picked = await api.pick(source)
          if (picked.folderName && picked.paths.length === 0) {
            get().pushToast(`No supported media found in "${picked.folderName}".`, 'warning')
            return []
          }
          paths = picked.paths
          if (picked.folderName) folder = picked.folderName
        } else {
          paths = source
        }
      } catch (err) {
        get().pushToast(`Couldn't open the file picker: ${(err as Error).message}`, 'warning')
        return []
      }
      if (paths.length === 0 || left()) return []

      // Files already in the project are reused rather than imported twice.
      const existing = new Map(get().media.filter((m) => m.path).map((m) => [m.path!, m]))
      const reused = paths.map((p) => existing.get(p)).filter((m): m is MediaAsset => !!m)
      const fresh = paths.filter((p) => !existing.has(p))

      set((s) => ({ importing: s.importing + fresh.length }))
      let added: MediaAsset[] = []
      try {
        const result = fresh.length > 0 ? await api.import(fresh, { proxyPolicy: get().proxyPolicy }) : { imported: [], failed: [] }
        if (left()) {
          if (result.imported.length > 0) void api.remove(result.imported.map((m) => m.id))
          return []
        }
        const now = Date.now()
        added = result.imported.map((m, i) => assetFromImport(m, folder, now + i))
        set((s) => ({
          media: [...s.media, ...added],
          mediaFolders: folder && !s.mediaFolders.includes(folder) ? [...s.mediaFolders, folder] : s.mediaFolders,
          dirty: added.length > 0 ? true : s.dirty,
          ...(result.failed.length > 0 ? { importFailures: result.failed, dialog: 'import-report' as const } : {})
        }))
        if (opts.quiet) {
          // The caller reports.
        } else if (added.length > 0) {
          get().pushToast(`Imported ${added.length} ${added.length === 1 ? 'file' : 'files'}${folder ? ` into "${folder}"` : ''}.`, 'success')
        } else if (reused.length > 0 && !opts.place) {
          get().pushToast(reused.length === 1 ? `"${reused[0].name}" is already in this project.` : `These ${reused.length} files are already in this project.`, 'info')
        }
      } catch (err) {
        if (left()) return []
        get().pushToast(`Import failed: ${(err as Error).message}`, 'warning')
      } finally {
        set((s) => ({ importing: Math.max(0, s.importing - fresh.length) }))
      }

      // Dropped onto the timeline: place everything end to end from the drop point.
      if (opts.place) {
        const byPath = new Map([...reused, ...added].map((m) => [m.path!, m]))
        let time = opts.place.time ?? get().playhead
        for (const p of paths) {
          const asset = byPath.get(p)
          if (!asset) continue
          get().placeMediaAsset(asset, { ...opts.place, time })
          time += asset.type === 'image' && !asset.animated ? prefs().stillSeconds : asset.duration
        }
      }
      return [...reused, ...added]
    },
    applyMediaJob: (u) => {
      const asset = get().media.find((m) => m.id === u.mediaId)
      if (!asset) return
      let next: MediaAsset = asset
      if (u.status === 'failed') {
        if (u.kind === 'proxy') {
          next = { ...asset, proxy: { status: 'failed', progress: 0, error: u.error } }
          get().pushToast(`Proxy for "${asset.name}" failed. ${u.error ?? ''}`.trim(), 'warning')
        } else {
          next = { ...asset, jobErrors: { ...asset.jobErrors, [u.kind]: u.error ?? 'Failed' } }
        }
      } else if (u.kind === 'proxy') {
        if (u.status === 'canceled') next = { ...asset, proxy: undefined }
        else if (u.status === 'done') next = { ...asset, proxy: { status: 'done', progress: 1, url: u.url, width: u.width, height: u.height } }
        else next = { ...asset, proxy: { status: u.status === 'queued' ? 'queued' : 'running', progress: u.progress ?? asset.proxy?.progress ?? 0 } }
      } else if (u.status === 'done') {
        if (u.kind === 'thumbnail') next = { ...asset, thumbUrl: u.url }
        else if (u.kind === 'filmstrip' && u.filmstrip) next = { ...asset, filmstrip: u.filmstrip }
        else if (u.kind === 'waveform' && u.waveform) next = { ...asset, waveform: u.waveform, audio: u.audio }
      }
      if (next !== asset) set((s) => ({ media: s.media.map((m) => (m.id === asset.id ? next : m)) }))
    },
    removeMedia: (ids) => {
      const s = get()
      const remove = new Set(ids)
      // The open timeline, the ones it was opened from, and the insides of other compounds.
      const all = [s.sequence, ...s.parents.map((p) => p.sequence), ...s.media.filter((m) => !remove.has(m.id)).flatMap((m) => (m.compound ? [m.compound] : []))]
      const used = all.flatMap((q) => q.clips).filter((c) => c.mediaId && remove.has(c.mediaId))
      if (used.length > 0) {
        const names = Array.from(new Set(used.map((c) => s.media.find((m) => m.id === c.mediaId)?.name ?? c.name)))
        s.pushToast(`${names.length === 1 ? `"${names[0]}" is` : `${names.length} files are`} used on a timeline. Delete those clips first.`, 'warning')
        return
      }
      releaseMedia(s.media.filter((m) => remove.has(m.id)))
      set({ media: s.media.filter((m) => !remove.has(m.id)), dirty: true })
    },
    createProxy: (id) => {
      const asset = get().media.find((m) => m.id === id)
      if (!asset?.path || asset.type !== 'video') return
      set((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, proxy: { status: 'queued', progress: 0 } } : m)) }))
      void window.filmflora?.media.createProxy(id).catch((e: Error) => get().pushToast(`Couldn't start proxy: ${e.message}`, 'warning'))
    },
    deleteProxy: (id) => {
      const asset = get().media.find((m) => m.id === id)
      if (!asset) return
      releaseVideoSources([id])
      forgetUrls([asset.proxy?.url])
      set((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, proxy: undefined } : m)) }))
      void window.filmflora?.media.deleteProxy(id).catch(() => undefined)
    },
    revealMedia: (id) => {
      void window.filmflora?.media.reveal(id).catch(() => undefined)
    },
    createMediaFolder: (name) => {
      const clean = name.trim().replace(/\s+/g, ' ').slice(0, 60)
      if (!clean) return null
      const s = get()
      if (s.mediaFolders.some((f) => f.toLowerCase() === clean.toLowerCase())) {
        s.pushToast(`A folder named "${clean}" already exists.`, 'warning')
        return null
      }
      set({ mediaFolders: [...s.mediaFolders, clean], dirty: true })
      return clean
    },
    moveMediaToFolder: (ids, folder) => {
      const move = new Set(ids)
      set((s) => ({ media: s.media.map((m) => (move.has(m.id) ? { ...m, folder } : m)), dirty: true }))
    },
    setProxyPolicy: (proxyPolicy) => {
      writePref(PREF_PROXY_POLICY, proxyPolicy)
      set({ proxyPolicy })
    },
    setGpuPreview: (gpuPreview) => {
      writePref(PREF_GPU_PREVIEW, gpuPreview)
      set({ gpuPreview })
    },
    setUseProxies: (useProxies) => {
      writePref(PREF_USE_PROXIES, useProxies)
      set({ useProxies })
    },
    applyEffectToClip: (clipId, item) =>
      commit((seq) => {
        const clip = seq.clips.find((c) => c.id === clipId)
        const fx = effectFromItem(item)
        if (!clip || clip.kind === 'audio' || isLocked(seq, clip)) return null
        if (clip.effects.some((e) => e.presetId === fx.presetId)) {
          get().pushToast(`"${fx.name}" is already on this clip. Its settings are in the Inspector.`, 'info')
          return null
        }
        return { clips: updateClip(seq.clips, clipId, (c) => ({ ...c, effects: [...c.effects, fx] })) }
      }),
    replaceEffect: (clipId, presetId, item) => {
      const fx = effectFromItem(item)
      let done = false
      commit((seq) => {
        const clip = seq.clips.find((c) => c.id === clipId)
        if (!clip || isLocked(seq, clip) || fx.presetId === presetId) return null
        if (clip.effects.some((e) => e.presetId === fx.presetId)) {
          get().pushToast(`"${fx.name}" is already on this clip.`, 'info')
          return null
        }
        done = true
        return { clips: updateClip(seq.clips, clipId, (c) => withoutParams({ ...c, effects: c.effects.map((e) => (e.presetId === presetId ? fx : e)) }, `fx.${presetId}.`)) }
      })
      if (done) get().selectItem({ kind: 'effect', clipId, presetId: fx.presetId })
    },
    removeEffect: (clipId, presetId) =>
      commit((seq) => ({
        clips: updateClip(seq.clips, clipId, (c) => withoutParams({ ...c, effects: c.effects.filter((e) => e.presetId !== presetId) }, `fx.${presetId}.`))
      })),
    toggleEffect: (clipId, presetId) =>
      commit((seq) => ({
        clips: updateClip(seq.clips, clipId, (c) => ({ ...c, effects: c.effects.map((e) => (e.presetId === presetId ? { ...e, disabled: !e.disabled } : e)) }))
      })),
    moveEffect: (clipId, presetId, dir) =>
      commit((seq) => {
        const effects = [...(seq.clips.find((c) => c.id === clipId)?.effects ?? [])]
        const i = effects.findIndex((e) => e.presetId === presetId)
        const j = i + dir
        if (i < 0 || j < 0 || j >= effects.length) return null
        ;[effects[i], effects[j]] = [effects[j], effects[i]]
        return { clips: updateClip(seq.clips, clipId, (c) => ({ ...c, effects })) }
      }),
    setTransition: (clipId, item) =>
      commit((seq) => {
        const clip = seq.clips.find((c) => c.id === clipId)
        if (!clip || clip.kind === 'audio' || isLocked(seq, clip)) return null
        const old = clip.transitionIn
        const presetId = item.presetId ?? item.id
        // Swapping one transition for another keeps its length.
        const transitionIn = { presetId, name: item.name, duration: old?.duration ?? Math.min(prefs().transitionSeconds, clip.duration / 2) }
        return { clips: updateClip(seq.clips, clipId, (c) => ({ ...(old && old.presetId !== presetId ? withoutParams(c, `tr.${old.presetId}.`) : c), transitionIn })) }
      }),
    setTransitionEasing: (clipId, easing) =>
      commit((seq) => ({ clips: updateClip(seq.clips, clipId, (c) => (c.transitionIn ? { ...c, transitionIn: { ...c.transitionIn, easing } } : c)) })),
    removeTransition: (clipId) =>
      commit((seq) => {
        const clip = seq.clips.find((c) => c.id === clipId)
        if (!clip?.transitionIn || isLocked(seq, clip)) return null
        return { clips: updateClip(seq.clips, clipId, (c) => withoutParams({ ...c, transitionIn: undefined }, 'tr.')) }
      }),
    importLut: async (file) => {
      try {
        const cube = parseCube(await file.text())
        const id = `cube:${newId('lut')}`
        const name = cube.title || file.name.replace(/\.cube$/i, '')
        registerLut(id, cube)
        set((s) => ({ importedLuts: [...s.importedLuts, { id, name, group: 'Imported' }], dirty: true }))
        get().pushToast(`Imported the LUT "${name}".`, 'success')
        return id
      } catch (err) {
        get().pushToast(`"${file.name}" could not be imported. ${(err as Error).message}`, 'warning')
        return null
      }
    },
    importSticker: async (file) => {
      try {
        if (file.size > 20 * 1024 * 1024) throw new Error('The file is larger than 20 MB')
        let json: unknown
        try {
          json = JSON.parse(await file.text())
        } catch {
          throw new Error("It isn't a JSON file")
        }
        const data = checkLottie(json)
        const id = newId('lottie')
        await registerLottie(id, data)
        const name = file.name.replace(/\.json$/i, '')
        set((s) => ({ importedStickers: [...s.importedStickers, { id, name, data }], dirty: true }))
        get().pushToast(`Imported the sticker "${name}".`, 'success')
        return id
      } catch (err) {
        get().pushToast(`"${file.name}" could not be imported. ${(err as Error).message}.`, 'warning')
        return null
      }
    },
    editText: (editingTextId) => set(editingTextId ? { editingTextId, playing: false, inspectorTab: 'text' } : { editingTextId: null }),
    setCompare: (compare) => set({ compare }),

    // ------------------------------------------------------------ edits
    deleteSelected: (ripple) => {
      const s = get()
      // A selected transition or effect goes on its own; its clip stays.
      const item = selectActiveItem(s)
      if (item) {
        if (item.kind === 'transition') s.removeTransition(item.clipId)
        else s.removeEffect(item.clipId, item.presetId)
        set({ selectedItem: null })
        return
      }
      const ids = withLinked(s.sequence, editableSelection(s).map((c) => c.id), s.linkedSelection)
      if (ids.size === 0) return
      const useRipple = ripple ?? s.ripple
      commit((seq) => {
        const unlocked = new Set(seq.tracks.filter((t) => !t.locked).map((t) => t.id))
        return { clips: useRipple ? rippleDeleteSync(seq.clips, ids, unlocked) : fixLinks(seq.clips.filter((c) => !ids.has(c.id))) }
      })
    },
    splitAtPlayhead: () => {
      const s = get()
      const t = snapToFrame(s.playhead, s.sequence.fps)
      const under = (c: Clip) => t > c.start && t < clipEnd(c) && !trackOf(s.sequence, c.trackId)?.locked
      const selected = editableSelection(s).filter(under)
      const baseIds = selected.length > 0 ? selected.map((c) => c.id) : s.sequence.clips.filter(under).map((c) => c.id)
      const ids = new Set([...withLinked(s.sequence, baseIds, s.linkedSelection)].filter((id) => under(s.sequence.clips.find((c) => c.id === id)!)))
      if (ids.size === 0) {
        s.pushToast('Move the playhead over a clip to split it.', 'warning')
        return
      }
      commit((seq) => {
        const rightIds = new Map<string, string>()
        ids.forEach((id) => rightIds.set(id, newId('clip')))
        const clips: Clip[] = []
        for (const c of seq.clips) {
          const parts = ids.has(c.id) ? splitClip(c, t, rightIds.get(c.id)!, minDuration(seq.fps)) : null
          if (!parts) {
            clips.push(c)
            continue
          }
          const [left, right] = parts
          // Keep linked pairs linked on both halves.
          if (c.linkedId && rightIds.has(c.linkedId)) right.linkedId = rightIds.get(c.linkedId)
          else right.linkedId = undefined
          clips.push(left, right)
        }
        return { clips }
      })
    },
    copySelection: () => {
      const s = get()
      const ids = withLinked(s.sequence, editableSelection(s).map((c) => c.id), s.linkedSelection)
      const clipboard = s.sequence.clips.filter((c) => ids.has(c.id))
      if (clipboard.length) set({ clipboard })
    },
    cutSelection: () => {
      if (editableSelection(get()).length === 0) return
      set({ selectedItem: null })
      get().copySelection()
      get().deleteSelected()
    },
    paste: () => {
      const s = get()
      if (s.clipboard.length === 0) return
      const minStart = Math.min(...s.clipboard.map((c) => c.start))
      const idMap = new Map(s.clipboard.map((c) => [c.id, newId('clip')]))
      const pasted: string[] = []
      commit((seq) => {
        // Only clips whose track still exists and is unlocked; the group keeps its relative timing.
        const source = s.clipboard.filter((c) => {
          const track = trackOf(seq, c.trackId)
          return track && !track.locked
        })
        if (source.length === 0) return null
        const relative = source.map((c) => ({ ...c, start: c.start - minStart }))
        const offset = findPasteOffset(seq.clips, relative, snapToFrame(s.playhead, seq.fps))
        const copies = relative.map((c) => ({ ...c, id: idMap.get(c.id)!, start: c.start + offset, linkedId: c.linkedId ? idMap.get(c.linkedId) : undefined }))
        pasted.push(...copies.map((c) => c.id))
        return { clips: fixLinks([...seq.clips, ...copies]) }
      })
      if (pasted.length === 0) s.pushToast('Nothing to paste: the copied clips were on tracks that are locked or deleted.', 'warning')
      set({ selectedClipIds: pasted })
    },
    toggleReverse: () => {
      const ids = new Set(editableSelection(get()).map((c) => c.id))
      if (ids.size) commit((seq) => ({ clips: seq.clips.map((c) => (ids.has(c.id) ? { ...c, reversed: !c.reversed } : c)) }))
    },
    toggleClipMute: () => {
      const ids = new Set(editableSelection(get()).map((c) => c.id))
      if (ids.size) commit((seq) => ({ clips: seq.clips.map((c) => (ids.has(c.id) ? { ...c, muted: !c.muted } : c)) }))
    },
    freezeFrame: () => {
      const s = get()
      const t = snapToFrame(s.playhead, s.sequence.fps)
      const target = editableSelection(s).find((c) => c.kind === 'video' && t > c.start && t < clipEnd(c))
      if (!target) {
        s.pushToast('Select a video clip under the playhead to freeze a frame.', 'warning')
        return
      }
      const FREEZE = 2
      commit((seq) => {
        if (!splitClip(target, t, 'probe', minDuration(seq.fps))) return null
        // Insert 2 s of time on every unlocked track so audio and other layers stay in sync,
        // then fill the hole on the target track with the still.
        const unlocked = new Set(seq.tracks.filter((tr) => !tr.locked).map((tr) => tr.id))
        const clips = insertTime(seq.clips, unlocked, t, FREEZE, () => newId('clip'))
        const freeze = makeClip({ trackId: target.trackId, kind: 'image', name: `${target.name} (Freeze)`, mediaId: target.mediaId, start: t, duration: FREEZE, hue: target.hue })
        // The still shows the exact source frame under the playhead.
        freeze.sourceIn = sourceAt(target, t - target.start)
        return { clips: [...clips, freeze] }
      })
    },
    detachAudio: () => {
      const s = get()
      const video = editableSelection(s).find((c) => c.kind === 'video')
      if (!video) {
        s.pushToast('Select a video clip to detach its audio.', 'warning')
        return
      }
      let detached = false
      commit((seq, state) => {
        if (video.linkedId) {
          detached = true
          const partner = video.linkedId
          return { clips: seq.clips.map((c) => (c.id === video.id || c.id === partner ? { ...c, linkedId: undefined } : c)) }
        }
        const asset = state.media.find((m) => m.id === video.mediaId)
        if (!asset?.hasAudio) return null
        const r = autoTrack(seq.tracks, seq.clips, 'audio', video.start, video.duration)
        const audio = makeClip({ trackId: r.trackId, kind: 'audio', name: video.name, mediaId: video.mediaId, start: video.start, duration: video.duration, sourceIn: video.sourceIn, speed: video.speed, ramp: video.ramp, reversed: video.reversed, hue: video.hue })
        detached = true
        return { tracks: r.tracks, clips: [...seq.clips, audio] }
      })
      if (detached) s.pushToast('Audio detached. Video and audio now move independently.', 'success')
      else s.pushToast('This clip has no audio to detach.', 'info')
    },
    setClipSpeed: (clipId, speed) => retime(clipId, { speed: Math.min(100, Math.max(0.01, speed)) }),
    setClipRamp: (clipId, ramp) => retime(clipId, ramp?.length ? { ramp } : { speed: get().sequence.clips.find((c) => c.id === clipId)?.speed ?? 1 }),
    setClipProp: (clipId, key, value) => get().setClipProps(clipId, { [key]: value }, `prop:${clipId}:${key}`),
    setClipProps: (clipId, values, coalesceKey) =>
      commit((seq, state) => {
        const clip = seq.clips.find((c) => c.id === clipId)
        if (!clip || propsUnchanged(state, clip, values)) return null
        return { clips: updateClip(seq.clips, clipId, (c) => withProps(state, c, values)) }
      }, coalesceKey ?? `props:${clipId}:${Object.keys(values).sort().join(',')}`),
    resetClipProps: (clipId, keys) =>
      commit((seq) => {
        const clip = seq.clips.find((c) => c.id === clipId)
        if (!clip || keys.every((k) => clip.props[k] === undefined && !clip.keyframes[k])) return null
        return {
          clips: updateClip(seq.clips, clipId, (c) => {
            const props = { ...c.props }
            const keyframes = { ...c.keyframes }
            keys.forEach((k) => {
              delete props[k]
              delete keyframes[k]
            })
            return { ...c, props, keyframes }
          })
        }
      }),
    toggleKeyframe: (clipId, key) =>
      editKeyframes(clipId, key, (kfs, c, state) => {
        const t = localPlayhead(state, c)
        const i = keyframeIndexAt(kfs, t, kfTolerance(state))
        if (i >= 0) return kfs.filter((_, j) => j !== i)
        // The new keyframe holds the value the property has right now.
        const v = kfs.length ? valueAt(kfs, t) : getNum(c, key as PropKey)
        return upsertKeyframe(kfs, t, v, () => newId('kf'))
      }),
    clearKeyframes: (clipId, key) => editKeyframes(clipId, key, (kfs) => (kfs.length ? [] : null)),
    moveKeyframe: (clipId, key, kfId, t) =>
      editKeyframes(
        clipId,
        key,
        (kfs, c, state) => {
          const k = kfs.find((x) => x.id === kfId)
          if (!k) return null
          // Frame-aligned, inside the clip, and never on top of another keyframe.
          const fps = state.sequence.fps
          let nt = Math.min(c.duration, Math.max(0, Math.round(t * fps) / fps))
          if (kfs.some((x) => x.id !== kfId && Math.abs(x.t - nt) < KEYFRAME_EPS)) return null
          if (Math.abs(nt - k.t) < KEYFRAME_EPS) return null
          nt = Math.max(0, nt)
          return kfs.map((x) => (x.id === kfId ? { ...x, t: nt } : x))
        },
        `kfmove:${clipId}:${kfId}`
      ),
    updateKeyframe: (clipId, key, kfId, patch, coalesceKey) =>
      editKeyframes(
        clipId,
        key,
        (kfs) => {
          const k = kfs.find((x) => x.id === kfId)
          if (!k) return null
          const next: Keyframe = { ...k, ...patch }
          if (next.easing === 'bezier' && !next.bezier) next.bezier = [...EASING_CURVES.bezier]
          return kfs.map((x) => (x.id === kfId ? next : x))
        },
        coalesceKey ?? `kf:${clipId}:${kfId}:${Object.keys(patch).join(',')}`
      ),
    deleteKeyframe: (clipId, key, kfId) => editKeyframes(clipId, key, (kfs) => (kfs.some((x) => x.id === kfId) ? kfs.filter((x) => x.id !== kfId) : null)),
    jumpToKeyframe: (clipId, dir, key) => {
      const s = get()
      const c = s.sequence.clips.find((x) => x.id === clipId)
      if (!c) return
      const t = adjacentKeyframe(c, s.playhead - c.start, dir, key)
      if (t === null) return
      s.seek(c.start + Math.min(c.duration - 1 / s.sequence.fps, Math.max(0, t)))
    },
    applyPanZoom: (clipId, from, to, easing) =>
      commit((seq) => {
        const c = seq.clips.find((x) => x.id === clipId)
        if (!c) return null
        const end = Math.max(0, c.duration - 1 / seq.fps)
        const kf = (a: number, b: number): Keyframe[] => [
          { id: newId('kf'), t: 0, v: a, easing },
          { id: newId('kf'), t: end, v: b, easing: 'linear' }
        ]
        return {
          clips: updateClip(seq.clips, clipId, () => ({
            ...c,
            keyframes: { ...c.keyframes, scale: kf(from.scale, to.scale), posX: kf(from.posX, to.posX), posY: kf(from.posY, to.posY) }
          }))
        }
      }),
    saveCustomPreset: (clipId) => {
      const clip = get().sequence.clips.find((c) => c.id === clipId)
      if (!clip) return
      const own = prefs().customPresets
      let n = own.length + 1
      while (own.some((p) => p.name === `Custom ${n}`)) n++
      const name = `Custom ${n}`
      // The words of a title and things that fit only this clip's footage stay out.
      const props = Object.fromEntries(Object.entries(clip.props).filter(([k]) => !PERSONAL.includes(k)))
      setPrefs({ customPresets: [...own, { id: newId('preset'), name, kind: clip.kind, props, effects: clip.effects }] })
      get().pushToast(`Saved "${name}" to your custom presets.`, 'success')
    },

    applyCustomPreset: (clipId, preset) =>
      commit((seq) => ({
        clips: updateClip(seq.clips, clipId, (c) => ({
          ...c,
          props: { ...c.props, ...preset.props },
          // A keyframed value would hide the preset's.
          keyframes: Object.fromEntries(Object.entries(c.keyframes).filter(([k]) => !(k in preset.props))),
          effects: [...c.effects, ...preset.effects.filter((e) => !c.effects.some((x) => x.presetId === e.presetId))]
        }))
      })),

    // ------------------------------------------------------------ tracks
    addTrack: (kind) =>
      commit((seq) => {
        const count = seq.tracks.filter((t) => t.kind === kind).length
        const track = makeTrack(kind, count + 1)
        return { tracks: kind === 'video' ? [track, ...seq.tracks] : [...seq.tracks, track] }
      }),
    deleteTrack: (trackId) =>
      commit((seq) => {
        const track = trackOf(seq, trackId)
        if (!track) return null
        if (seq.tracks.filter((t) => t.kind === track.kind).length <= 1) {
          get().pushToast(`A project needs at least one ${track.kind} track.`, 'warning')
          return null
        }
        return { tracks: seq.tracks.filter((t) => t.id !== trackId), clips: seq.clips.filter((c) => c.trackId !== trackId) }
      }),
    toggleTrackFlag: (trackId, flag) => {
      commit((seq) => ({ tracks: seq.tracks.map((t) => (t.id === trackId ? { ...t, [flag]: !t[flag] } : t)) }))
      if (flag === 'locked') {
        // Clips on a newly locked track cannot stay selected.
        const clipIds = new Set(get().sequence.clips.filter((c) => c.trackId === trackId).map((c) => c.id))
        set((s) => ({ selectedClipIds: s.selectedClipIds.filter((id) => !clipIds.has(id)) }))
      }
    },
    cycleTrackHeight: (trackId) =>
      commit((seq) => ({
        tracks: seq.tracks.map((t) => (t.id === trackId ? { ...t, height: t.height === 'compact' ? 'normal' : t.height === 'normal' ? 'tall' : 'compact' } : t))
      })),
    renameTrack: (trackId, name) =>
      commit((seq) => ({ tracks: seq.tracks.map((t) => (t.id === trackId ? { ...t, name: name.trim() || t.name } : t)) })),

    // ------------------------------------------------------------ markers
    addMarker: () => {
      const s = get()
      const t = snapToFrame(s.playhead, s.sequence.fps)
      commit((seq) => {
        if (seq.markers.some((m) => Math.abs(m.time - t) < 1e-6)) return null
        const marker: Marker = { id: newId('mk'), time: t, label: `Marker ${seq.markers.length + 1}`, color: '#F5B83D' }
        return { markers: [...seq.markers, marker].sort((a, b) => a.time - b.time) }
      })
    },
    removeMarker: (id) => commit((seq) => ({ markers: seq.markers.filter((m) => m.id !== id) })),

    // ------------------------------------------------------------ history
    undo: () =>
      set((s) => {
        const prev = s.past[s.past.length - 1]
        if (!prev) return {}
        const seq = s.sequence
        const alive = new Set(prev.clips.map((c) => c.id))
        return {
          sequence: { ...seq, ...prev },
          past: s.past.slice(0, -1),
          future: [snapshotOf(seq), ...s.future],
          selectedClipIds: s.selectedClipIds.filter((id) => alive.has(id)),
          lastCommit: { key: null, at: 0 },
          dirty: true
        }
      }),
    redo: () =>
      set((s) => {
        const next = s.future[0]
        if (!next) return {}
        const seq = s.sequence
        const alive = new Set(next.clips.map((c) => c.id))
        return {
          sequence: { ...seq, ...next },
          past: [...s.past, snapshotOf(seq)],
          future: s.future.slice(1),
          selectedClipIds: s.selectedClipIds.filter((id) => alive.has(id)),
          lastCommit: { key: null, at: 0 },
          dirty: true
        }
      }),

    jumpHistory: (index) =>
      set((s) => {
        const states = [...s.past, snapshotOf(s.sequence), ...s.future]
        const to = states[index]
        if (!to || index === s.past.length) return {}
        const alive = new Set(to.clips.map((c) => c.id))
        return {
          sequence: { ...s.sequence, ...to },
          past: states.slice(0, index),
          future: states.slice(index + 1),
          selectedClipIds: s.selectedClipIds.filter((id) => alive.has(id)),
          lastCommit: { key: null, at: 0 },
          dirty: true
        }
      }),

    // ------------------------------------------------------------ panels
    setLibraryTab: (libraryTab) => set({ libraryTab }),
    setLibraryCategory: (tab, category) => set((s) => ({ libraryCategory: { ...s.libraryCategory, [tab]: category } })),
    setLibrarySearch: (tab, q) => set((s) => ({ librarySearch: { ...s.librarySearch, [tab]: q } })),
    setMediaView: (mediaView) => set({ mediaView }),
    setMediaSort: (mediaSort) => set({ mediaSort }),
    setInspectorTab: (inspectorTab) => set({ inspectorTab }),
    openInspectorTab: (tab) => {
      if (get().selectedClipIds.length === 0) {
        get().pushToast('Select a clip on the timeline first.', 'warning')
        return
      }
      set({ inspectorTab: tab })
    },
    startCrop: () => {
      const clip = selectPrimaryClip(get())
      if (!clip || (clip.kind !== 'video' && clip.kind !== 'image')) {
        get().pushToast('Select a video or image clip to crop.', 'warning')
        return
      }
      // Show the clip: the crop handles live on its picture in the player.
      if (get().playhead < clip.start || get().playhead >= clipEnd(clip)) get().seek(clip.start)
      set({ cropClipId: clip.id, playerTool: null, inspectorTab: 'video', playing: false })
    },
    endCrop: () => set({ cropClipId: null }),
    setPlayerTool: (playerTool) => set(playerTool ? { playerTool, cropClipId: null, editingTextId: null, playing: false } : { playerTool }),
    setMatte: (matteId) => set({ matteId }),
    openDialog: (dialog) => set({ dialog, playing: false }),
    closeDialog: () => set({ dialog: null }),
    pushToast: (message, tone = 'info') => {
      const id = newId('toast')
      set((s) => ({ toasts: [...s.toasts.slice(-3), { id, message, tone }] }))
      window.setTimeout(() => get().dismissToast(id), 3200)
    },
    dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
    resetLayout: () => {
      // Panel sizes persist in localStorage under our "filmflora.layout" group ids.
      Object.keys(localStorage)
        .filter((k) => k.includes('filmflora.layout'))
        .forEach((k) => localStorage.removeItem(k))
      set((s) => ({ layoutNonce: s.layoutNonce + 1 }))
    }
  }
})

/** The selected transition or effect, if it still exists (an undo may have taken it away). */
export const selectActiveItem = (s: EditorState): TimelineItem | null => {
  const item = s.selectedItem
  const clip = item && s.sequence.clips.find((c) => c.id === item.clipId)
  if (!item || !clip) return null
  if (item.kind === 'transition') return clip.transitionIn && s.selectedClipIds.length === 0 ? item : null
  return clip.effects.some((e) => e.presetId === item.presetId) && s.selectedClipIds.includes(clip.id) ? item : null
}
/** Convenience selectors. */
export const selectDuration = (s: EditorState): number => sequenceDuration(s.sequence)
export const selectPrimaryClip = (s: EditorState): Clip | undefined => {
  if (s.selectedClipIds.length === 0) return undefined
  const ids = new Set(s.selectedClipIds)
  const selected = s.sequence.clips.filter((c) => ids.has(c.id))
  // Prefer the visual member of a linked pair so the inspector shows video tabs.
  return selected.find((c) => c.kind !== 'audio') ?? selected[0]
}
