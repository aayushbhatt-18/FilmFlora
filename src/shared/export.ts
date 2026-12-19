import type { Resolution } from './project'

/** What can be exported, shared by the export dialog, the renderer's frame loop and the FFmpeg encoder. */

export type ExportFormat = 'mp4' | 'mov' | 'mkv' | 'webm' | 'gif' | 'png' | 'mp3' | 'wav'
export type VideoCodec = 'h264' | 'h265' | 'prores' | 'vp9'

export interface FormatInfo {
  id: ExportFormat
  label: string
  /** Video codecs it can hold; empty = audio only, or fixed by the format. */
  codecs: VideoCodec[]
  video: boolean
  audio: boolean
}
export const EXPORT_FORMATS: readonly FormatInfo[] = [
  { id: 'mp4', label: 'MP4', codecs: ['h264', 'h265'], video: true, audio: true },
  { id: 'mov', label: 'MOV', codecs: ['h264', 'h265', 'prores'], video: true, audio: true },
  { id: 'mkv', label: 'MKV', codecs: ['h264', 'h265'], video: true, audio: true },
  { id: 'webm', label: 'WEBM', codecs: ['vp9'], video: true, audio: true },
  { id: 'gif', label: 'GIF animation', codecs: [], video: true, audio: false },
  { id: 'png', label: 'PNG image sequence', codecs: [], video: true, audio: false },
  { id: 'mp3', label: 'MP3 (sound only)', codecs: [], video: false, audio: true },
  { id: 'wav', label: 'WAV (sound only)', codecs: [], video: false, audio: true }
]
export const formatInfo = (id: ExportFormat): FormatInfo => EXPORT_FORMATS.find((f) => f.id === id)!
export const CODEC_LABELS: Record<VideoCodec, string> = { h264: 'H.264', h265: 'H.265 (HEVC)', prores: 'Apple ProRes', vp9: 'VP9' }

export const QUALITY_LEVELS = ['Low', 'Medium', 'High', 'Best'] as const
export type QualityLevel = (typeof QUALITY_LEVELS)[number]

/** Constant quality, or a target bitrate that may vary (VBR) or not (CBR). */
export type RateControl = { mode: 'quality'; level: QualityLevel } | { mode: 'vbr' | 'cbr'; mbps: number }

export const EXPORT_FPS = [24, 25, 30, 50, 60] as const
export const GIF_FPS = [10, 15, 20, 25] as const
/** Length of the short side, named like the usual resolutions. */
export const EXPORT_HEIGHTS = [480, 720, 1080, 1440, 2160] as const

export interface ExportSettings {
  format: ExportFormat
  codec: VideoCodec
  /** Short side in pixels, the project's own size, or an exact size. */
  size: number | 'project' | Resolution
  fps: number
  rate: RateControl
  audioKbps: number
  /** Encode on the graphics card when it can. */
  hardware: boolean
}

export const DEFAULT_EXPORT: ExportSettings = { format: 'mp4', codec: 'h264', size: 1080, fps: 30, rate: { mode: 'quality', level: 'High' }, audioKbps: 192, hardware: true }

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** Size of the file, and of the picture inside it (smaller when a custom size has another shape: black bars fill the rest). */
export function exportSize(project: Resolution, size: ExportSettings['size']): { out: Resolution; picture: Resolution } {
  const wanted = size === 'project' ? project : size
  if (typeof wanted === 'number') {
    const k = wanted / Math.min(project.width, project.height)
    const r = { width: even(project.width * k), height: even(project.height * k) }
    return { out: r, picture: r }
  }
  const out = { width: even(wanted.width), height: even(wanted.height) }
  const k = Math.min(out.width / project.width, out.height / project.height)
  return { out, picture: { width: Math.min(out.width, even(project.width * k)), height: Math.min(out.height, even(project.height * k)) } }
}

const BITS_PER_PIXEL: Record<QualityLevel, number> = { Low: 0.045, Medium: 0.08, High: 0.13, Best: 0.22 }
const EFFICIENCY: Record<VideoCodec, number> = { h264: 1, h265: 0.6, vp9: 0.6, prores: 1 }
const PRORES_BPP: Record<QualityLevel, number> = { Low: 0.72, Medium: 1.64, High: 2.36, Best: 3.54 }

/** A sensible bitrate (Mbps) for a quality level; also how big a constant-quality file is expected to get. */
export function suggestedMbps(size: Resolution, fps: number, codec: VideoCodec, level: QualityLevel): number {
  const px = size.width * size.height
  // Larger pictures need fewer bits per pixel, higher frame rates fewer bits per frame.
  const bpp = codec === 'prores' ? PRORES_BPP[level] : BITS_PER_PIXEL[level] * EFFICIENCY[codec] * Math.pow((1920 * 1080) / px, 0.25) * Math.pow(30 / fps, 0.3)
  const mbps = (px * fps * bpp) / 1e6
  return mbps < 10 ? Math.round(mbps * 10) / 10 : Math.round(mbps)
}

/** Roughly how large the file will be, in bytes. */
export function estimateBytes(s: ExportSettings, size: Resolution, seconds: number): number {
  const px = size.width * size.height
  const f = formatInfo(s.format)
  if (s.format === 'wav') return seconds * 48000 * 4
  if (s.format === 'png') return px * 1.4 * s.fps * seconds
  if (s.format === 'gif') return px * 0.35 * s.fps * seconds
  const audio = f.audio ? (f.video && s.codec === 'prores' ? 1536 : s.audioKbps) * 1000 : 0
  const video = f.video ? (s.rate.mode === 'quality' ? suggestedMbps(size, s.fps, s.codec, s.rate.level) : s.rate.mbps) * 1e6 : 0
  return ((audio + video) * seconds) / 8
}

export interface ExportPreset {
  id: string
  group: 'device' | 'social'
  name: string
  hint: string
  settings: Partial<ExportSettings>
  /** Shape the platform expects (width / height); the dialog says so when the project has another one. */
  aspect?: number
}
export const EXPORT_PRESETS: readonly ExportPreset[] = [
  { id: 'youtube', group: 'social', name: 'YouTube', hint: '1080p · H.264 · 12 Mbps', aspect: 16 / 9, settings: { format: 'mp4', codec: 'h264', size: 1080, rate: { mode: 'vbr', mbps: 12 }, audioKbps: 320 } },
  { id: 'youtube-4k', group: 'social', name: 'YouTube 4K', hint: '2160p · H.265 · 45 Mbps', aspect: 16 / 9, settings: { format: 'mp4', codec: 'h265', size: 2160, rate: { mode: 'vbr', mbps: 45 }, audioKbps: 320 } },
  { id: 'tiktok', group: 'social', name: 'TikTok', hint: '1080 × 1920 · H.264 · 10 Mbps', aspect: 9 / 16, settings: { format: 'mp4', codec: 'h264', size: 1080, fps: 30, rate: { mode: 'vbr', mbps: 10 }, audioKbps: 192 } },
  { id: 'reels', group: 'social', name: 'Instagram Reels', hint: '1080 × 1920 · H.264 · 8 Mbps', aspect: 9 / 16, settings: { format: 'mp4', codec: 'h264', size: 1080, fps: 30, rate: { mode: 'vbr', mbps: 8 }, audioKbps: 192 } },
  { id: 'facebook', group: 'social', name: 'Facebook', hint: '1080p · H.264 · 8 Mbps', settings: { format: 'mp4', codec: 'h264', size: 1080, fps: 30, rate: { mode: 'vbr', mbps: 8 }, audioKbps: 192 } },
  { id: 'phone', group: 'device', name: 'Phone and tablet', hint: '1080p · H.264', settings: { format: 'mp4', codec: 'h264', size: 1080, fps: 30, rate: { mode: 'quality', level: 'Medium' } } },
  { id: 'tv', group: 'device', name: '4K TV', hint: '2160p · H.265', settings: { format: 'mp4', codec: 'h265', size: 2160, rate: { mode: 'quality', level: 'High' } } },
  { id: 'small', group: 'device', name: 'Small file', hint: '720p · H.264 · easy to send', settings: { format: 'mp4', codec: 'h264', size: 720, fps: 30, rate: { mode: 'quality', level: 'Low' }, audioKbps: 128 } },
  { id: 'edit', group: 'device', name: 'Further editing', hint: 'ProRes 422 HQ · project size', settings: { format: 'mov', codec: 'prores', size: 'project', rate: { mode: 'quality', level: 'Best' } } }
]

/** How the rendered pixels arrive at the encoder: planar 4:2:0 (BT.709, video range) or RGBA. */
export type ExportPixels = 'i420' | 'rgba'
export const exportPixels = (s: Pick<ExportSettings, 'format' | 'codec'>): ExportPixels => (s.format === 'gif' || s.format === 'png' || s.codec === 'prores' ? 'rgba' : 'i420')
export const frameBytes = (r: Resolution, p: ExportPixels): number => (p === 'rgba' ? r.width * r.height * 4 : (r.width * r.height * 3) / 2)

/** One export as the main process needs it. */
export interface ExportRequest {
  name: string
  /** Absolute folder, or null for a temporary preview file shown inside the app. */
  folder: string | null
  settings: ExportSettings
  out: Resolution
  picture: Resolution
  frames: number
  seconds: number
  /** Finished audio mix, or null when nothing can be heard. */
  mixId: string | null
}
export interface ExportStarted {
  id: string
  /** The encoder in use, e.g. "NVIDIA NVENC" or "Software". */
  encoder: string
}
export interface ExportFinished {
  path: string
  bytes: number
  /** Preview files only: where the app can play it. */
  url?: string
}
export interface EncoderInfo {
  codec: 'h264' | 'h265'
  /** FFmpeg encoder name. */
  id: string
  label: string
}
