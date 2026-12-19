import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveBinaries } from '../../src/main/media/binaries'
import { run } from '../../src/main/media/process'

/**
 * Generates small sample media with FFmpeg's own test sources (testsrc2, sine),
 * so the tests need no external files.
 */

export const bins = () => resolveBinaries()

export async function makeTempDir(prefix = 'filmflora-test-'): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix))
}

export async function removeDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true })
}

const ff = (args: string[]) => run(bins().ffmpeg, ['-v', 'error', '-y', ...args])

export interface VideoSpec {
  width?: number
  height?: number
  seconds?: number
  fps?: number
  audio?: boolean
  vcodec?: string[]
  acodec?: string[]
}

export async function makeVideo(out: string, spec: VideoSpec = {}): Promise<string> {
  const { width = 640, height = 360, seconds = 3, fps = 30, audio = true } = spec
  const args = ['-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=${fps}:duration=${seconds}`]
  if (audio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=48000:duration=${seconds}`)
  args.push(...(spec.vcodec ?? ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p']))
  if (audio) args.push(...(spec.acodec ?? ['-c:a', 'aac', '-b:a', '96k']))
  args.push('-shortest', out)
  await ff(args)
  return out
}

export async function makeAudio(out: string, seconds = 2, codec: string[] = []): Promise<string> {
  await ff(['-f', 'lavfi', '-i', `sine=frequency=330:sample_rate=44100:duration=${seconds}`, ...codec, out])
  return out
}

export async function makeImage(out: string, width = 320, height = 240): Promise<string> {
  await ff(['-f', 'lavfi', '-i', `testsrc2=size=${width}x${height}:rate=1`, '-frames:v', '1', '-update', '1', out])
  return out
}

export async function makeGif(out: string): Promise<string> {
  await ff(['-f', 'lavfi', '-i', 'testsrc2=size=160x120:rate=10:duration=1', out])
  return out
}

export async function makeSvg(out: string): Promise<string> {
  await writeFile(out, '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100" viewBox="0 0 200 100"><rect width="200" height="100" fill="teal"/></svg>')
  return out
}

/** A directory chain whose total path length exceeds Windows' legacy 260-char MAX_PATH. */
export async function makeLongDir(root: string): Promise<string> {
  let dir = root
  while (dir.length < 280) dir = join(dir, 'a-really-long-folder-name-for-path-tests')
  await mkdir(dir, { recursive: true })
  return dir
}

export async function probeStreams(file: string): Promise<{ width?: number; height?: number; duration: number; codecs: string[] }> {
  const { stdout } = await run(bins().ffprobe, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file])
  const json = JSON.parse(stdout.toString('utf8')) as { streams: { codec_name: string; width?: number; height?: number }[]; format: { duration?: string } }
  const v = json.streams.find((s) => s.width)
  return { width: v?.width, height: v?.height, duration: Number(json.format.duration ?? 0), codecs: json.streams.map((s) => s.codec_name) }
}

/**
 * Decodes source frame `n` of a video with FFmpeg itself, scaled to w×h RGBA:
 * the ground truth for frame-accuracy checks of the preview.
 */
export async function decodeFrame(path: string, n: number, w: number, h: number): Promise<Buffer> {
  const { stdout } = await run(bins().ffmpeg, ['-v', 'error', '-i', path, '-vf', `select=eq(n\\,${n}),scale=${w}:${h}:flags=bilinear`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'])
  return stdout
}

/** Mean absolute RGB difference (0..255) between two equally sized RGBA images. */
export function frameDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let sum = 0
  let n = 0
  for (let i = 0; i < Math.min(a.length, b.length); i += 4) {
    sum += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2])
    n += 3
  }
  return n ? sum / n : Infinity
}

/** A clip of one flat colour with a brighter square, so colour and mixing are easy to measure. */
export async function makeColorVideo(out: string, color: string, seconds = 3, fps = 30): Promise<string> {
  await ff(['-f', 'lavfi', '-i', `color=c=${color}:size=1280x720:rate=${fps}:duration=${seconds}`, '-vf', 'drawbox=x=40:y=40:w=200:h=200:color=white:t=fill', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', out])
  return out
}

/** Hand-held-like footage: a still, detailed picture filmed by a camera that shakes as `offset` says (pixels at time t). */
export async function makeShakyVideo(out: string, x: string, y: string, seconds = 3): Promise<string> {
  // prettier-ignore
  await ff(['-f', 'lavfi', '-i', 'color=gray:size=90x52:rate=30', '-t', String(seconds),
    '-vf', `noise=alls=100:all_seed=4,trim=end_frame=1,scale=1440:832:flags=bicubic,loop=loop=-1:size=1,setpts=N/30/TB,crop=1280:720:x='80+${x}':y='45+${y}'`,
    '-r', '30', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-pix_fmt', 'yuv420p', out])
  return out
}

/** A checkered square (160 px) moving along x(t), y(t) (its top left corner) over a calm background. */
export async function makeMovingObject(out: string, x: string, y: string, seconds = 3): Promise<string> {
  // prettier-ignore
  await ff(['-f', 'lavfi', '-i', `gradients=size=1280x720:rate=30:duration=${seconds}:c0=#305070:c1=#706040:speed=0.0001:seed=2`,
    '-f', 'lavfi', '-i', `testsrc2=size=160x160:rate=30:duration=${seconds}`,
    '-filter_complex', `[1:v]trim=end_frame=1,loop=loop=-1:size=1,setpts=N/30/TB[o];[0:v][o]overlay=x='${x}':y='${y}':shortest=1`,
    '-t', String(seconds), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-pix_fmt', 'yuv420p', out])
  return out
}
