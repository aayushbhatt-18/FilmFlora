/** Media import types shared by the main process (FFmpeg pipeline) and the renderer. */

export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'mkv', 'avi', 'webm'] as const
export const AUDIO_EXTENSIONS = ['mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus'] as const
export const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'bmp'] as const
export const SUPPORTED_EXTENSIONS: readonly string[] = [...VIDEO_EXTENSIONS, ...AUDIO_EXTENSIONS, ...IMAGE_EXTENSIONS]

export type ProbedType = 'video' | 'audio' | 'image'

export interface ProbeResult {
  type: ProbedType
  /** Seconds. 0 for still images. */
  duration: number
  /** Display dimensions (rotation already applied). */
  width?: number
  height?: number
  fps?: number
  rotation?: number
  hasVideo: boolean
  hasAudio: boolean
  videoCodec?: string
  audioCodec?: string
  sampleRate?: number
  channels?: number
  /** Bits per second (container-level). */
  bitrate?: number
  container: string
  /** True for animated GIF/WebP (treated as video without audio). */
  animated?: boolean
}

export interface ImportedMedia {
  id: string
  path: string
  name: string
  size: number
  mtimeMs: number
  probe: ProbeResult
}

export type ImportFailureCode = 'unsupported' | 'not-found' | 'permission' | 'unreadable' | 'empty'

export interface ImportFailure {
  path: string
  name: string
  code: ImportFailureCode
  /** Human-readable explanation suitable for showing to the user. */
  reason: string
}

export interface ImportResult {
  imported: ImportedMedia[]
  failed: ImportFailure[]
}

export interface RestoreResult {
  imported: ImportedMedia[]
  missing: { id: string; reason: string }[]
}

export interface CacheInfo {
  path: string
  bytes: number
  /** Takes effect after a restart when it differs from `path`. */
  next: string
}

/** When to generate proxies automatically on import. */
export type ProxyPolicy = 'off' | 'above-720p' | 'above-1080p' | 'above-4k'

export interface ImportOptions {
  proxyPolicy: ProxyPolicy
}

export interface PickResult {
  paths: string[]
  /** Set when a folder was picked: its base name, used as the media folder. */
  folderName?: string
  /** Files in the folder that were skipped because they are not supported. */
  skipped?: number
}

export type MediaJobKind = 'thumbnail' | 'filmstrip' | 'waveform' | 'proxy'
export type MediaJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'canceled'

export interface FilmstripInfo {
  url: string
  frames: number
  tileWidth: number
  tileHeight: number
}

export interface WaveformInfo {
  url: string
  /** Peak values per second of source audio (one Uint8 each). */
  peaksPerSecond: number
}

/** Conformed playback audio: raw s16le interleaved PCM served from the cache. */
export interface ConformedAudio {
  url: string
  sampleRate: number
  channels: number
  /** Sample frames in the file. */
  frames: number
}

/** A processed copy of a file's audio with the same timing. */
export interface AudioVariantSpec {
  /** Semitones (fractions allowed), 0 = unchanged. */
  pitch: number
  /** Denoise strength 0..100, 0 = off. */
  denoise: number
}

export interface MediaJobUpdate {
  mediaId: string
  kind: MediaJobKind
  status: MediaJobStatus
  /** 0..1 while running (proxy only). */
  progress?: number
  /** Result URL (ffmedia://…) when done. */
  url?: string
  filmstrip?: FilmstripInfo
  waveform?: WaveformInfo
  /** With the waveform: the conformed playback audio. */
  audio?: ConformedAudio
  /** Proxy output dimensions. */
  width?: number
  height?: number
  error?: string
}

export interface BinaryInfo {
  path: string
  version: string
  ok: boolean
  error?: string
}

export interface FfmpegInfo {
  ffmpeg: BinaryInfo
  ffprobe: BinaryInfo
  /** Hardware H.264 encoders compiled into the bundled FFmpeg (availability on this GPU is checked at export time). */
  hardwareEncoders: string[]
}

const PIXELS: Record<Exclude<ProxyPolicy, 'off'>, number> = {
  'above-720p': 1280 * 720,
  'above-1080p': 1920 * 1080,
  'above-4k': 3840 * 2160
}
/** Media above this bitrate gets a proxy regardless of resolution (unless proxies are off). */
export const PROXY_BITRATE_THRESHOLD = 60_000_000

/** Decides whether a probed video should get a proxy under the given policy. */
export function needsProxy(probe: ProbeResult, policy: ProxyPolicy): boolean {
  if (policy === 'off' || probe.type !== 'video' || probe.animated || !probe.width || !probe.height) return false
  return probe.width * probe.height > PIXELS[policy] || (probe.bitrate ?? 0) > PROXY_BITRATE_THRESHOLD
}

export function extensionOf(path: string): string {
  const base = path.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : ''
}

export function isSupportedPath(path: string): boolean {
  return SUPPORTED_EXTENSIONS.includes(extensionOf(path))
}

export type RecordingKind = 'voice' | 'screen' | 'webcam'

/** A screen or window that can be recorded. */
export interface ScreenSource {
  id: string
  name: string
  /** PNG data URL; empty when the system has no picture of it. */
  thumb: string
  screen: boolean
}
