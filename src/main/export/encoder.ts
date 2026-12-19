import type { ExportRequest, QualityLevel, RateControl } from '@shared/export'
import { exportPixels, formatInfo } from '@shared/export'

/** Builds FFmpeg command lines for the export. Pure, so tests can check them. */

const MIX_INPUT = ['-f', 'f32le', '-ar', '48000', '-ac', '2'] as const

const CRF: Record<'h264' | 'h265' | 'vp9', Record<QualityLevel, number>> = {
  h264: { Low: 28, Medium: 23, High: 19, Best: 15 },
  h265: { Low: 30, Medium: 26, High: 22, Best: 18 },
  vp9: { Low: 40, Medium: 34, High: 28, Best: 20 }
}

const kbps = (mbps: number, k = 1) => `${Math.max(64, Math.round(mbps * 1000 * k))}k`

/** Bitrate arguments shared by the encoders that understand the generic options. */
const target = (r: Exclude<RateControl, { mode: 'quality' }>) =>
  r.mode === 'cbr' ? ['-b:v', kbps(r.mbps), '-minrate', kbps(r.mbps), '-maxrate', kbps(r.mbps), '-bufsize', kbps(r.mbps)] : ['-b:v', kbps(r.mbps), '-maxrate', kbps(r.mbps, 1.5), '-bufsize', kbps(r.mbps, 2)]

/** Arguments of one video encoder: an FFmpeg hardware encoder name, or 'software'. */
export function videoArgs(encoder: string, codec: 'h264' | 'h265' | 'vp9', rate: RateControl): string[] {
  const q = rate.mode === 'quality' ? CRF[codec][rate.level] : 0
  switch (encoder.split('_')[1]) {
    case 'nvenc':
      return ['-c:v', encoder, '-preset', 'p5', '-tune', 'hq', ...(rate.mode === 'quality' ? ['-rc', 'vbr', '-cq', String(q), '-b:v', '0'] : rate.mode === 'cbr' ? ['-rc', 'cbr', '-b:v', kbps(rate.mbps), '-bufsize', kbps(rate.mbps)] : ['-rc', 'vbr', ...target(rate)])]
    case 'qsv':
      return ['-c:v', encoder, '-preset', 'medium', ...(rate.mode === 'quality' ? ['-global_quality', String(q)] : target(rate))]
    case 'amf':
      return ['-c:v', encoder, '-quality', 'balanced', ...(rate.mode === 'quality' ? ['-rc', 'cqp', '-qp_i', String(q), '-qp_p', String(q + 2)] : ['-rc', rate.mode === 'cbr' ? 'cbr' : 'vbr_peak', ...target(rate)])]
    case 'videotoolbox':
      // Quality runs the other way, from 1 to 100.
      return ['-c:v', encoder, ...(rate.mode === 'quality' ? ['-q:v', String(Math.round(100 - q * 1.9))] : target(rate))]
  }
  if (codec === 'vp9') return ['-c:v', 'libvpx-vp9', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-tile-columns', '2', ...(rate.mode === 'quality' ? ['-crf', String(q), '-b:v', '0'] : target(rate))]
  if (codec === 'h265') return ['-c:v', 'libx265', '-preset', 'fast', '-x265-params', 'log-level=error', ...(rate.mode === 'quality' ? ['-crf', String(q)] : target(rate))]
  // Filler data (nal-hrd) keeps a constant bitrate constant in still scenes.
  return ['-c:v', 'libx264', '-preset', 'medium', '-profile:v', 'high', ...(rate.mode === 'quality' ? ['-crf', String(q)] : [...target(rate), ...(rate.mode === 'cbr' ? ['-x264-params', 'nal-hrd=cbr'] : [])])]
}

const PRORES_PROFILE: Record<QualityLevel, string> = { Low: '0', Medium: '1', High: '2', Best: '3' }
const BT709 = ['-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv']

/** Command line of the encoder that reads frames from stdin (and the mix from a file) and writes `file`. */
export function encodeArgs(r: ExportRequest, encoder: string, mix: string | null, file: string): string[] {
  const { settings: s, out, picture } = r
  const info = formatInfo(s.format)
  const sound = info.audio && mix ? [...MIX_INPUT, '-i', mix] : []
  const common = ['-hide_banner', '-v', 'error', '-nostats', '-y']
  if (!info.video) {
    return [...common, ...sound, ...(s.format === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', `${s.audioKbps}k`] : ['-c:a', 'pcm_s16le']), '-f', s.format, file]
  }
  const pixels = exportPixels(s)
  const input = ['-f', 'rawvideo', '-pixel_format', pixels === 'rgba' ? 'rgba' : 'yuv420p', ...(pixels === 'rgba' ? [] : BT709), '-video_size', `${picture.width}x${picture.height}`, '-framerate', String(s.fps), '-i', 'pipe:0']
  const pad = out.width !== picture.width || out.height !== picture.height ? [`pad=${out.width}:${out.height}:(ow-iw)/2:(oh-ih)/2:black`] : []
  if (s.format === 'png') return [...common, ...input, '-vf', [...pad, 'format=rgb24'].join(','), '-f', 'image2', '-start_number', '1', file]
  // The palette needs the whole film, so a lossless copy is made first (see gifArgs).
  if (s.format === 'gif') return [...common, ...input, '-vf', [...pad, 'format=bgr0'].join(','), '-c:v', 'libx264rgb', '-qp', '0', '-preset', 'ultrafast', '-f', 'matroska', file]

  const tags = 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709'
  const convert = s.codec === 'prores' ? ['scale=out_color_matrix=bt709:out_range=tv:flags=accurate_rnd+full_chroma_int', 'format=yuv422p10le'] : ['format=yuv420p']
  const video =
    s.codec === 'prores'
      ? ['-c:v', 'prores_ks', '-profile:v', PRORES_PROFILE[s.rate.mode === 'quality' ? s.rate.level : 'High'], '-vendor', 'apl0']
      : [...videoArgs(encoder, s.codec, s.rate), '-g', String(Math.round(s.fps * 2))]
  const audio = !sound.length
    ? ['-an']
    : s.codec === 'prores'
      ? ['-c:a', 'pcm_s16le']
      : s.format === 'webm'
        ? ['-c:a', 'libopus', '-b:a', `${s.audioKbps}k`]
        : ['-c:a', 'aac', '-b:a', `${s.audioKbps}k`]
  const container = s.format === 'mp4' || s.format === 'mov' ? ['-movflags', '+faststart', ...(s.codec === 'h265' ? ['-tag:v', 'hvc1'] : [])] : []
  return [...common, ...input, ...sound, '-map', '0:v:0', ...(sound.length ? ['-map', '1:a:0'] : []), '-vf', [...pad, ...convert, tags].join(','), ...video, ...BT709, ...audio, ...container, '-f', s.format === 'mkv' ? 'matroska' : s.format, file]
}

/** Turns the lossless copy into a GIF with one palette made for the whole film. */
export function gifArgs(copy: string, file: string): string[] {
  return ['-hide_banner', '-v', 'error', '-nostats', '-y', '-i', copy, '-i', copy, '-filter_complex', '[0:v]palettegen=stats_mode=diff[p];[1:v][p]paletteuse=dither=sierra2_4a:diff_mode=rectangle', '-loop', '0', '-f', 'gif', file]
}
