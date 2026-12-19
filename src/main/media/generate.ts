import { rename, rm, stat, writeFile } from 'node:fs/promises'
import type { ProbeResult } from '@shared/media'
import { run } from './process'

/**
 * Derived-media generators. Each writes to a temporary "*.part" file and
 * renames it into place only on success, so a crash or cancel never leaves a
 * half-written file that a later cache lookup would trust.
 */

async function atomic<T>(out: string, work: (tmp: string) => Promise<T>): Promise<T> {
  const tmp = `${out}.part`
  try {
    const result = await work(tmp)
    await rename(tmp, out)
    return result
  } catch (err) {
    await rm(tmp, { force: true })
    throw err
  }
}

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** Poster frame: 320px wide JPEG (PNG for stills so transparency survives). */
export function generateThumbnail(ffmpeg: string, input: string, out: string, probe: ProbeResult, signal?: AbortSignal): Promise<void> {
  const still = probe.type === 'image'
  const at = still ? 0 : Math.min(1, probe.duration * 0.1)
  return atomic(out, async (tmp) => {
    const args = ['-v', 'error', '-y']
    if (at > 0) args.push('-ss', at.toFixed(3))
    // The temp name has no image extension, so name the muxer and encoder explicitly.
    args.push('-i', input, '-frames:v', '1', '-vf', "scale='min(320,iw)':-2", '-f', 'image2', '-update', '1')
    args.push('-c:v', still ? 'png' : 'mjpeg')
    if (!still) args.push('-q:v', '4')
    args.push(tmp)
    await run(ffmpeg, args, { signal })
  })
}

export interface FilmstripResult {
  frames: number
  tileWidth: number
  tileHeight: number
}

export const FILMSTRIP_TILE_HEIGHT = 90

/** Frames sampled evenly across the clip: one every ~2 s, between 6 and 20. */
export function filmstripFrameCount(duration: number): number {
  return Math.min(20, Math.max(6, Math.ceil(duration / 2)))
}

/**
 * Horizontal sprite of evenly spaced frames, used for hover scrubbing in the
 * library and the thumbnail strip on timeline clips. Each frame is a separate
 * input with its own fast seek, so long files are not decoded end to end.
 */
export function generateFilmstrip(ffmpeg: string, input: string, out: string, probe: ProbeResult, signal?: AbortSignal): Promise<FilmstripResult> {
  const frames = filmstripFrameCount(probe.duration)
  const aspect = probe.width && probe.height ? probe.width / probe.height : 16 / 9
  const tileHeight = FILMSTRIP_TILE_HEIGHT
  const tileWidth = even(Math.min(160, Math.max(50, tileHeight * aspect)))
  const last = Math.max(0, probe.duration - 0.1)

  return atomic(out, async (tmp) => {
    const args = ['-v', 'error', '-y']
    for (let i = 0; i < frames; i++) {
      const t = Math.min(last, ((i + 0.5) * probe.duration) / frames)
      args.push('-threads', '1', '-ss', t.toFixed(3), '-i', input)
    }
    const chains = Array.from(
      { length: frames },
      (_, i) =>
        `[${i}:v:0]scale=${tileWidth}:${tileHeight}:force_original_aspect_ratio=decrease,pad=${tileWidth}:${tileHeight}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,format=yuvj420p[v${i}]`
    )
    const stack = `${Array.from({ length: frames }, (_, i) => `[v${i}]`).join('')}hstack=inputs=${frames}[out]`
    args.push('-filter_complex', `${chains.join(';')};${stack}`, '-map', '[out]', '-frames:v', '1', '-c:v', 'mjpeg', '-q:v', '5', '-f', 'image2', '-update', '1', tmp)
    await run(ffmpeg, args, { signal })
    return { frames, tileWidth, tileHeight }
  })
}

export const PEAKS_PER_SECOND = 100
const WAVE_RATE = 8000
/** Sample rate of conformed playback audio (the usual output device rate). */
export const CONFORM_RATE = 48000

export interface AudioResult {
  peaksPerSecond: number
  count: number
  sampleRate: number
  channels: number
  /** Sample frames in the conformed PCM file. */
  frames: number
}

/**
 * One FFmpeg pass, two outputs:
 *  - waveform peaks: 8 kHz mono PCM on a pipe; the absolute peak of every
 *    10 ms bucket is kept as one byte (0–255). Streaming keeps memory flat.
 *  - conformed audio: raw signed 16-bit little-endian PCM at 48 kHz (mono, or
 *    stereo for 2+ channel sources) that the preview streams in small chunks
 *    with HTTP range requests. Raw PCM needs no decoder, so every chunk is
 *    sample-exact and any codec FFmpeg reads plays in the preview.
 */
export function generateAudio(
  ffmpeg: string,
  input: string,
  peaksOut: string,
  pcmOut: string,
  sourceChannels: number | undefined,
  signal?: AbortSignal,
  /** FFmpeg options describing a raw input. */
  inputFormat: readonly string[] = []
): Promise<AudioResult> {
  const channels = (sourceChannels ?? 2) >= 2 ? 2 : 1
  const bucket = WAVE_RATE / PEAKS_PER_SECOND
  const peaks: number[] = []
  let current = 0
  let inBucket = 0
  let carry: Buffer | null = null

  const onStdout = (chunk: Buffer) => {
    let buf = carry ? Buffer.concat([carry, chunk]) : chunk
    const usable = buf.length - (buf.length % 2)
    carry = usable < buf.length ? buf.subarray(usable) : null
    buf = buf.subarray(0, usable)
    for (let i = 0; i < buf.length; i += 2) {
      const v = Math.abs(buf.readInt16LE(i))
      if (v > current) current = v
      if (++inBucket === bucket) {
        peaks.push(current)
        current = 0
        inBucket = 0
      }
    }
  }

  return atomic(peaksOut, (peaksTmp) =>
    atomic(pcmOut, async (pcmTmp) => {
      // prettier-ignore
      await run(ffmpeg, [
        '-v', 'error', '-y', ...inputFormat, '-i', input,
        '-vn', '-ac', String(channels), '-ar', String(CONFORM_RATE), '-f', 's16le', pcmTmp,
        '-vn', '-ac', '1', '-ar', String(WAVE_RATE), '-f', 's16le', 'pipe:1'
      ], { signal, onStdout })
      if (inBucket > 0) peaks.push(current)
      const bytes = Uint8Array.from(peaks, (p) => Math.min(255, Math.round((p / 32768) * 255)))
      await writeFile(peaksTmp, bytes)
      const size = (await stat(pcmTmp)).size
      return { peaksPerSecond: PEAKS_PER_SECOND, count: bytes.length, sampleRate: CONFORM_RATE, channels, frames: Math.floor(size / (2 * channels)) }
    })
  )
}

export const PROXY_LONG_SIDE = 1280

/** Proxy dimensions: longest side 1280px, even numbers, aspect preserved. */
export function proxySize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(1, PROXY_LONG_SIDE / Math.max(width, height))
  return { width: even(width * scale), height: even(height * scale) }
}

/**
 * Edit-friendly H.264 proxy: ≤1280px, short GOP (15) for fast seeking, AAC audio,
 * moov atom at the front. Reports progress 0..1 from FFmpeg's -progress output.
 */
export function generateProxy(
  ffmpeg: string,
  input: string,
  out: string,
  probe: ProbeResult,
  opts: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}
): Promise<{ width: number; height: number }> {
  const size = proxySize(probe.width ?? 1280, probe.height ?? 720)
  let text = ''
  const onStdout = (chunk: Buffer) => {
    text += chunk.toString('utf8')
    const lines = text.split('\n')
    text = lines.pop() ?? ''
    for (const line of lines) {
      const m = /^out_time_(?:us|ms)=(\d+)/.exec(line.trim())
      if (m && probe.duration > 0) opts.onProgress?.(Math.min(1, Number(m[1]) / 1e6 / probe.duration))
    }
  }
  return atomic(out, async (tmp) => {
    await run(
      ffmpeg,
      [
        '-v', 'error', '-y', '-i', input,
        '-map', '0:v:0', '-map', '0:a:0?',
        '-vf', `scale=${size.width}:${size.height},setsar=1`,
        '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '15', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart',
        '-progress', 'pipe:1', '-nostats',
        '-f', 'mp4', tmp
      ],
      { signal: opts.signal, onStdout }
    )
    opts.onProgress?.(1)
    return size
  })
}
