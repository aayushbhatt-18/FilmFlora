import { create } from 'zustand'
import type { RecordingKind, ScreenSource } from '@shared/media'
import { snapToFrame } from '@engine/timecode'
import { clipEnd, findFreeStart, sequenceDuration } from '@engine/timeline'
import { transportState } from '@renderer/lib/playback/transport'
import { makeClip, makeTrack } from '@renderer/lib/clips'
import { useEditor } from '@renderer/store/editorStore'

/**
 * Voiceover, screen and webcam recording. The browser's MediaRecorder encodes
 * live; chunks go straight to the main process, which writes and converts the
 * file. A voiceover is placed on the timeline exactly where it was spoken.
 */

export interface RecorderState {
  kind: RecordingKind | null
  phase: 'setup' | 'countdown' | 'recording' | 'saving'
  /** Why the microphone, camera or screen can't be used, in plain words. */
  problem: string | null
  mics: MediaDeviceInfo[]
  cameras: MediaDeviceInfo[]
  micId: string
  cameraId: string
  screens: ScreenSource[]
  screenId: string
  /** Record the microphone along with the screen or webcam. */
  withMic: boolean
  systemAudio: boolean
  /** Voiceover: play the timeline while recording, optionally without its sound. */
  playAlong: boolean
  muteProject: boolean
  cleanMic: boolean
  countdown: number
  seconds: number
  stream: MediaStream | null
}

export const useRecorder = create<RecorderState>()(() => ({
  kind: null,
  phase: 'setup',
  problem: null,
  mics: [],
  cameras: [],
  micId: '',
  cameraId: '',
  screens: [],
  screenId: '',
  withMic: true,
  systemAudio: false,
  playAlong: true,
  muteProject: false,
  cleanMic: true,
  countdown: 0,
  seconds: 0,
  stream: null
}))

const set = useRecorder.setState
const get = useRecorder.getState

const stopTracks = (s: MediaStream | null) => s?.getTracks().forEach((t) => t.stop())

function explain(err: unknown, device: string): string {
  const e = err as DOMException
  const mac = window.filmflora.platform === 'darwin'
  switch (e?.name) {
    case 'NotAllowedError':
      return `FilmFlora isn't allowed to use the ${device}. Allow it in ${mac ? 'System Settings → Privacy & Security' : 'your system’s privacy settings'}, then try again.`
    case 'NotFoundError':
    case 'OverconstrainedError':
      return `No ${device} was found. Connect one, then try again.`
    case 'NotReadableError':
      return `The ${device} is being used by another program. Close it, then try again.`
    default:
      return `The ${device} can't be used: ${e?.message || 'unknown error'}`
  }
}

/** Identifies the current setup, so a slow answer for an old choice is thrown away. */
let attempt = 0

/** Opens (or re-opens, after a changed setting) the devices for the live preview and level meter. */
export async function prepare(): Promise<void> {
  const mine = ++attempt
  const s = get()
  stopTracks(s.stream)
  set({ stream: null, problem: null })
  const { kind } = s
  if (!kind) return
  const audio: MediaTrackConstraints = { ...(s.micId ? { deviceId: { exact: s.micId } } : {}), echoCancellation: s.cleanMic, noiseSuppression: s.cleanMic, autoGainControl: s.cleanMic }
  const tracks: MediaStreamTrack[] = []
  let device = 'microphone'
  try {
    if (kind === 'webcam') {
      device = 'camera'
      if (!(await window.filmflora.record.askAccess('camera'))) throw new DOMException('', 'NotAllowedError')
      const cam = await navigator.mediaDevices.getUserMedia({ video: { ...(s.cameraId ? { deviceId: { exact: s.cameraId } } : {}), width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } })
      tracks.push(...cam.getTracks())
    }
    if (kind === 'screen') {
      device = 'screen'
      if (get().screens.length === 0) {
        const screens = await window.filmflora.record.sources()
        if (mine !== attempt) return
        set({ screens, screenId: screens.find((x) => x.screen)?.id ?? screens[0]?.id ?? '' })
      }
      if (!get().screenId) throw new DOMException('', 'NotAllowedError')
    }
    if (kind === 'voice' || s.withMic) {
      device = 'microphone'
      if (!(await window.filmflora.record.askAccess('microphone'))) throw new DOMException('', 'NotAllowedError')
      const mic = await navigator.mediaDevices.getUserMedia({ audio })
      tracks.push(...mic.getTracks())
    }
    const devices = await navigator.mediaDevices.enumerateDevices()
    const stream = new MediaStream(tracks)
    if (mine !== attempt) return stopTracks(stream)
    set({
      stream: tracks.length ? stream : null,
      mics: devices.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications'),
      cameras: devices.filter((d) => d.kind === 'videoinput')
    })
  } catch (err) {
    tracks.forEach((t) => t.stop())
    if (mine === attempt) set({ problem: explain(err, device) })
  }
}

export function openRecorder(kind: RecordingKind): void {
  if (get().phase !== 'setup' && get().kind) return
  useEditor.getState().pause()
  set({ kind, phase: 'setup', problem: null, screens: [], seconds: 0 })
  void prepare()
}

/** Changes a setting; device choices take effect immediately. */
export function configure(patch: Partial<Pick<RecorderState, 'micId' | 'cameraId' | 'screenId' | 'withMic' | 'systemAudio' | 'playAlong' | 'muteProject' | 'cleanMic'>>): void {
  set(patch)
  if ('micId' in patch || 'cameraId' in patch || 'withMic' in patch || 'cleanMic' in patch) void prepare()
}

// ------------------------------------------------------------ recording

interface Take {
  id: string
  recorder: MediaRecorder
  streams: MediaStream[]
  writes: Promise<void>[]
  /** Timeline time the voiceover started at. */
  at: number
  startedAt: number
  /** Seconds recorded before the timeline started to move. */
  lead: number
  restoreMute?: boolean
  context?: AudioContext
  timer: number
  failed?: string
}
let take: Take | null = null
let countdownTimer = 0

export function startRecording(): void {
  const s = get()
  if (s.phase !== 'setup' || !s.kind || (s.kind !== 'screen' && !s.stream)) return
  set({ phase: 'countdown', countdown: 3 })
  const step = () => {
    const left = get().countdown - 1
    if (left > 0) {
      set({ countdown: left })
      countdownTimer = window.setTimeout(step, 1000)
    } else {
      set({ countdown: 0 })
      begin().catch((err) => {
        set({ phase: 'setup', problem: explain(err, get().kind === 'screen' ? 'screen' : 'microphone') })
        void prepare()
      })
    }
  }
  countdownTimer = window.setTimeout(step, 1000)
}

/** One audio track out of several (microphone and system sound): MediaRecorder only records the first. */
function mixAudio(tracks: MediaStreamTrack[]): { track: MediaStreamTrack; context: AudioContext } {
  const context = new AudioContext()
  const out = context.createMediaStreamDestination()
  for (const t of tracks) context.createMediaStreamSource(new MediaStream([t])).connect(out)
  return { track: out.stream.getAudioTracks()[0], context }
}

async function begin(): Promise<void> {
  const s = get()
  const kind = s.kind!
  const streams: MediaStream[] = []
  let tracks = s.stream ? s.stream.getTracks() : []
  let context: AudioContext | undefined
  if (kind === 'screen') {
    await window.filmflora.record.chooseScreen(s.screenId, s.systemAudio)
    const display = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: s.systemAudio })
    streams.push(display)
    const audio = [...display.getAudioTracks(), ...tracks]
    if (audio.length > 1) {
      const mixed = mixAudio(audio)
      context = mixed.context
      tracks = [...display.getVideoTracks(), mixed.track]
    } else tracks = [...display.getVideoTracks(), ...audio]
  }
  const types = kind === 'voice' ? ['audio/webm;codecs=opus'] : ['video/webm;codecs=h264,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
  const recorder = new MediaRecorder(new MediaStream(tracks), {
    mimeType: types.find((t) => MediaRecorder.isTypeSupported(t)),
    audioBitsPerSecond: 256_000,
    ...(kind === 'voice' ? {} : { videoBitsPerSecond: 16_000_000 })
  })
  const id = await window.filmflora.record.begin(kind)
  const editor = useEditor.getState()
  const mine: Take = { id, recorder, streams, writes: [], at: editor.playhead, startedAt: 0, lead: 0, context, timer: 0 }
  take = mine
  recorder.ondataavailable = (e) => {
    if (!e.data.size) return
    // Reads and sends stay in order: each waits for the one before.
    const before = mine.writes[mine.writes.length - 1] ?? Promise.resolve()
    mine.writes.push(
      before
        .then(async () => window.filmflora.record.chunk(id, await e.data.arrayBuffer()))
        .catch((err: Error) => {
          mine.failed ??= err.message
        })
    )
  }
  // The screen share can be ended from the system's own bar, or a device unplugged.
  tracks.forEach((t) => t.addEventListener('ended', () => take === mine && void stopRecording()))
  recorder.onstart = () => {
    mine.startedAt = performance.now()
    if (kind === 'voice' && get().playAlong && editor.playhead < sequenceDuration(editor.sequence) - 0.1) {
      if (get().muteProject && !useEditor.getState().muted) {
        useEditor.getState().toggleMute()
        mine.restoreMute = true
      }
      useEditor.getState().play()
      // The timeline starts a moment later (decoders warm up): measure how much was recorded before that.
      const watch = () => {
        if (take !== mine) return
        const { playing, untilStart } = transportState()
        if (playing && Number.isFinite(untilStart)) mine.lead = (performance.now() - mine.startedAt) / 1000 + untilStart
        else requestAnimationFrame(watch)
      }
      watch()
    }
  }
  recorder.start(1000)
  set({ phase: 'recording', seconds: 0 })
  mine.timer = window.setInterval(() => set({ seconds: mine.startedAt ? (performance.now() - mine.startedAt) / 1000 : 0 }), 200)
}

async function endTake(t: Take): Promise<void> {
  clearInterval(t.timer)
  if (t.recorder.state !== 'inactive') {
    await new Promise<void>((resolve) => {
      t.recorder.onstop = () => resolve()
      t.recorder.stop()
    })
  }
  await Promise.all(t.writes)
  t.streams.forEach(stopTracks)
  void t.context?.close()
  const s = useEditor.getState()
  s.pause()
  if (t.restoreMute && s.muted) s.toggleMute()
}

export async function stopRecording(): Promise<void> {
  const t = take
  if (!t) return
  take = null
  const kind = get().kind!
  set({ phase: 'saving' })
  const s = useEditor.getState()
  try {
    await endTake(t)
    if (t.failed) throw new Error(t.failed)
    const path = await window.filmflora.record.finish(t.id)
    const [asset] = await s.importMedia([path], { folder: 'Recordings', quiet: true })
    if (!asset) throw new Error('The finished file could not be read')
    if (kind === 'voice') placeVoiceover(asset.id, asset.name, asset.duration, asset.hue, t.at, t.lead)
    else s.placeMediaAsset(asset, { time: t.at })
    s.pushToast(`${kind === 'voice' ? 'Voiceover' : 'Recording'} added to the timeline.`, 'success')
    closeRecorder()
  } catch (err) {
    void window.filmflora.record.cancel(t.id)
    set({ phase: 'setup', problem: `The recording could not be saved: ${(err as Error).message}` })
    void prepare()
  }
}

function placeVoiceover(mediaId: string, name: string, length: number, hue: number, at: number, lead: number): void {
  let id = ''
  useEditor.getState().edit((seq) => {
    const start = snapToFrame(at, seq.fps)
    const duration = Math.max(1 / seq.fps, length - lead)
    // Its own track; a second one if the first is already busy there.
    const free = seq.tracks.find((t) => t.kind === 'audio' && t.name.startsWith('Voiceover') && !t.locked && Math.abs(findFreeStart(seq.clips, t.id, start, duration) - start) < 1e-6)
    const count = seq.tracks.filter((t) => t.name.startsWith('Voiceover')).length
    const track = free ?? makeTrack('audio', 1, count ? `Voiceover ${count + 1}` : 'Voiceover')
    const clip = makeClip({ trackId: track.id, kind: 'audio', name, mediaId, start, duration, sourceIn: lead, hue })
    id = clip.id
    return { tracks: free ? seq.tracks : [...seq.tracks, track], clips: [...seq.clips, clip] }
  })
  const clip = useEditor.getState().sequence.clips.find((c) => c.id === id)
  useEditor.setState({ selectedClipIds: [id] })
  if (clip) useEditor.getState().seek(clipEnd(clip))
}

/** Throws the current take away and goes back to the setup. */
export async function discardRecording(): Promise<void> {
  clearTimeout(countdownTimer)
  const t = take
  take = null
  if (t) {
    await endTake(t)
    await window.filmflora.record.cancel(t.id)
    useEditor.getState().seek(t.at)
  }
  set({ phase: 'setup', countdown: 0, seconds: 0 })
}

export function closeRecorder(): void {
  attempt++
  stopTracks(get().stream)
  set({ kind: null, phase: 'setup', stream: null, problem: null, seconds: 0 })
}
