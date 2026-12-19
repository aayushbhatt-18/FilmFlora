import { open } from 'node:fs/promises'
import type { ProbeResult } from '@shared/media'
import { extensionOf } from '@shared/media'
import { run } from './process'

/** Subset of `ffprobe -print_format json -show_format -show_streams` output that we read. */
interface FfStream {
  codec_type?: string
  codec_name?: string
  width?: number
  height?: number
  avg_frame_rate?: string
  r_frame_rate?: string
  duration?: string
  nb_frames?: string
  nb_read_frames?: string
  sample_rate?: string
  channels?: number
  disposition?: { attached_pic?: number }
  tags?: Record<string, string>
  side_data_list?: { rotation?: number }[]
}
interface FfProbeJson {
  streams?: FfStream[]
  format?: { format_name?: string; duration?: string; bit_rate?: string }
}

const IMAGE_FORMAT = /(_pipe|image2|^png|^bmp|^webp)/
const IMAGE_CODECS = new Set(['png', 'mjpeg', 'bmp', 'webp', 'tiff', 'jpegls'])

export function parseRate(rate: string | undefined): number | undefined {
  if (!rate) return undefined
  const [n, d] = rate.split('/').map(Number)
  const v = d ? n / d : n
  return Number.isFinite(v) && v > 0 && v < 1000 ? Math.round(v * 1000) / 1000 : undefined
}

const num = (v: string | number | undefined): number | undefined => {
  const n = typeof v === 'number' ? v : v === undefined ? NaN : Number(v)
  return Number.isFinite(n) ? n : undefined
}

function rotationOf(s: FfStream): number {
  const side = s.side_data_list?.find((d) => typeof d.rotation === 'number')?.rotation
  const tag = num(s.tags?.rotate)
  const r = side ?? tag ?? 0
  return ((Math.round(r) % 360) + 360) % 360
}

/** Converts raw ffprobe JSON into FilmFlora's ProbeResult. Exported for unit tests. */
export function interpretProbe(json: FfProbeJson, path: string): ProbeResult {
  const streams = json.streams ?? []
  const format = json.format ?? {}
  const formatName = format.format_name ?? ''
  // Cover art in MP3/M4A is a video stream flagged attached_pic; it is not video.
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = streams.find((s) => s.codec_type === 'audio')
  if (!video && !audio) throw new Error('No audio or video streams found')

  const ext = extensionOf(path)
  const formatDuration = num(format.duration)
  const frames = num(video?.nb_read_frames) ?? num(video?.nb_frames)
  const isGifLike = ext === 'gif' || formatName === 'gif' || (ext === 'webp' && video?.codec_name === 'webp')
  const animated = isGifLike && ((frames ?? 0) > 1 || (formatDuration ?? 0) > 0.11)
  const stillImage =
    !!video && !audio && !animated && (IMAGE_FORMAT.test(formatName) || IMAGE_CODECS.has(video.codec_name ?? '') || isGifLike)

  let width = video?.width
  let height = video?.height
  const rotation = video ? rotationOf(video) : 0
  // FFmpeg auto-rotates on decode, so report display dimensions.
  if (rotation === 90 || rotation === 270) [width, height] = [height, width]

  const duration = stillImage ? 0 : (formatDuration ?? num(video?.duration) ?? num(audio?.duration) ?? 0)

  return {
    type: stillImage ? 'image' : video ? 'video' : 'audio',
    duration: Math.max(0, duration),
    width,
    height,
    fps: video && !stillImage ? (parseRate(video.avg_frame_rate) ?? parseRate(video.r_frame_rate)) : undefined,
    rotation: rotation || undefined,
    hasVideo: !!video,
    hasAudio: !!audio,
    videoCodec: video?.codec_name,
    audioCodec: audio?.codec_name,
    sampleRate: num(audio?.sample_rate),
    channels: audio?.channels,
    bitrate: num(format.bit_rate),
    container: formatName.split(',')[0] || ext,
    animated: animated || undefined
  }
}

export async function ffprobe(ffprobePath: string, input: string, signal?: AbortSignal): Promise<ProbeResult> {
  const args = ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams']
  // GIF/WebP frame counts are not in the header; counting is cheap for these small files.
  if (['gif', 'webp'].includes(extensionOf(input))) args.push('-count_frames')
  args.push(input)
  const { stdout } = await run(ffprobePath, args, { signal })
  return interpretProbe(JSON.parse(stdout.toString('utf8')) as FfProbeJson, input)
}

/**
 * SVG is not decodable by FFmpeg builds without librsvg, so its size is read
 * from the root element's width/height or viewBox.
 */
export async function probeSvg(input: string): Promise<ProbeResult> {
  const fh = await open(input, 'r')
  try {
    const buf = Buffer.alloc(16 * 1024)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    const head = buf.subarray(0, bytesRead).toString('utf8')
    const tag = /<svg\b[^>]*>/i.exec(head)?.[0]
    if (!tag) throw new Error('Not an SVG document')
    const attr = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, 'i').exec(tag)?.[1]
    const len = (v: string | undefined) => (v && !v.endsWith('%') ? Number.parseFloat(v) : NaN)
    let width = len(attr('width'))
    let height = len(attr('height'))
    const vb = attr('viewBox')
      ?.split(/[\s,]+/)
      .map(Number)
    if ((!Number.isFinite(width) || !Number.isFinite(height)) && vb && vb.length === 4) {
      width = vb[2]
      height = vb[3]
    }
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      width = 1024
      height = 1024
    }
    return {
      type: 'image',
      duration: 0,
      width: Math.round(width),
      height: Math.round(height),
      hasVideo: true,
      hasAudio: false,
      videoCodec: 'svg',
      container: 'svg'
    }
  } finally {
    await fh.close()
  }
}
