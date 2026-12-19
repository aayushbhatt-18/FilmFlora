/**
 * Core project data model: Project → Sequence → Tracks → Clips.
 * All times are in seconds on the sequence timeline unless noted otherwise.
 */

export type AspectRatioId = '16:9' | '9:16' | '1:1' | '4:5' | '21:9' | 'custom'

export interface Resolution {
  width: number
  height: number
}

export type TrackKind = 'video' | 'audio'
export type TrackHeight = 'compact' | 'normal' | 'tall'

export interface Track {
  id: string
  kind: TrackKind
  name: string
  locked: boolean
  hidden: boolean
  muted: boolean
  height: TrackHeight
  /** Audio track level in dB (default 0) and balance −100..100 (default 0). */
  volume?: number
  pan?: number
  solo?: boolean
  /** Set on the track that holds subtitles (listed in the Subtitles panel). */
  role?: 'subtitles'
}

export type ClipKind = 'video' | 'image' | 'audio' | 'title' | 'sticker'

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'add'
  | 'darken'
  | 'lighten'
  | 'difference'

export type PropValue = number | string | boolean

/** How a keyframed value travels from one keyframe to the next. */
export type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold' | 'bezier'

export interface Keyframe {
  id: string
  /** Clip-local timeline seconds (0 = the clip's first frame). */
  t: number
  v: number
  /** Easing of the segment from this keyframe to the next. */
  easing: Easing
  /** Control points (x1, y1, x2, y2) when easing is 'bezier'. */
  bezier?: [number, number, number, number]
}

export interface AppliedEffect {
  presetId: string
  name: string
  category: 'effect' | 'filter'
  /** Switched off in the Inspector without losing its settings. Parameters live in the clip's props as `fx.<presetId>.<param>`. */
  disabled?: boolean
}

export interface ClipTransition {
  presetId: string
  name: string
  /** Seconds */
  duration: number
  /** Overrides the preset's own easing. */
  easing?: Easing
}

/** An object's path through a source file. */
export interface MotionTrack {
  fps: number
  /** Source frame of the first sample. */
  first: number
  /** Box size at the start, as fractions of the picture. */
  w: number
  h: number
  /** Per frame: centre x, y (fractions of the picture), scale, rotation (radians), confidence 0..1. */
  data: number[]
}

export interface SpeedPoint {
  /** Source seconds. */
  s: number
  v: number
}

export interface Clip {
  id: string
  trackId: string
  kind: ClipKind
  name: string
  mediaId?: string
  /** Position on the timeline (seconds). */
  start: number
  /** Length on the timeline (seconds), already accounting for speed. */
  duration: number
  /** Offset into the source media (seconds). */
  sourceIn: number
  /** Source seconds per timeline second; with a speed ramp, the average. */
  speed: number
  /** Speed ramp: speeds at points of the SOURCE, eased in between (see engine/speed.ts). Absent = constant speed. */
  ramp?: SpeedPoint[]
  reversed: boolean
  muted: boolean
  /** Colour hue that identifies the clip where no picture is shown. */
  hue: number
  effects: AppliedEffect[]
  /** Transition from the clip before this one, centred on the cut (see transitionSpan). */
  transitionIn?: ClipTransition
  /** Inspector property values; absent keys fall back to the schema defaults. */
  props: Record<string, PropValue>
  /** Keyframed numeric properties: key → keyframes sorted by time. Overrides `props[key]`. */
  keyframes: Record<string, Keyframe[]>
  /** Id of the linked partner clip (video ↔ its audio). */
  linkedId?: string
  /** Result of following an object in this clip (motion tracking). */
  track?: MotionTrack
  /** For stickers: the sticker id, or `lottie:<id>` for an imported animation. For stock backgrounds: `stock:<id>`. */
  glyph?: string
  /** An empty place of a template, waiting for the user's media; the number is the order in which places are filled. */
  placeholder?: number
}

export interface Marker {
  id: string
  time: number
  label: string
  color: string
  /** Made by beat detection (removed and replaced as a group). */
  beat?: boolean
}

export interface Sequence {
  id: string
  name: string
  fps: number
  resolution: Resolution
  aspect: AspectRatioId
  /** Video tracks first (top of the stack first), then audio tracks. */
  tracks: Track[]
  clips: Clip[]
  /** Output level in dB, applied after all tracks (default 0). */
  masterVolume?: number
  markers: Marker[]
}

export type MediaType = 'video' | 'audio' | 'image'

export interface ProxyState {
  status: 'queued' | 'running' | 'done' | 'failed'
  /** 0..1 */
  progress: number
  url?: string
  width?: number
  height?: number
  error?: string
}

export interface MediaAsset {
  id: string
  /** A compound clip: its own timeline instead of a file. */
  compound?: Sequence
  name: string
  type: MediaType
  /** Seconds; images use a default still duration. */
  duration: number
  width?: number
  height?: number
  hasAudio?: boolean
  /** Fallback colour for assets without a thumbnail (while it is being made). */
  hue: number
  /** Media folder name; '' = no folder. */
  folder: string
  addedAt: number

  // ---- Imported files ----
  /** Why the file could not be found or read when the project was opened; such an asset has no url. */
  missing?: string
  /** Absolute path of the original file. */
  path?: string
  /** ffmedia:// URL serving the original file. */
  url?: string
  size?: number
  fps?: number
  videoCodec?: string
  audioCodec?: string
  sampleRate?: number
  channels?: number
  bitrate?: number
  container?: string
  /** Animated GIF/WebP. */
  animated?: boolean
  thumbUrl?: string
  filmstrip?: { url: string; frames: number; tileWidth: number; tileHeight: number }
  waveform?: { url: string; peaksPerSecond: number }
  /** Conformed playback audio (48 kHz s16le PCM) used by the preview's audio engine. */
  audio?: { url: string; sampleRate: number; channels: number; frames: number }
  proxy?: ProxyState
  /** Latest background-job error per kind (thumbnail/filmstrip/waveform). */
  jobErrors?: Partial<Record<'thumbnail' | 'filmstrip' | 'waveform', string>>
}

/** Default length of a still image placed on the timeline (seconds). */
export const STILL_DURATION = 5

export const ASPECT_PRESETS: Record<Exclude<AspectRatioId, 'custom'>, Resolution> = {
  '16:9': { width: 1920, height: 1080 },
  '9:16': { width: 1080, height: 1920 },
  '1:1': { width: 1080, height: 1080 },
  '4:5': { width: 1080, height: 1350 },
  '21:9': { width: 2560, height: 1080 }
}
