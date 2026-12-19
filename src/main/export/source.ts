import { spawn, type ChildProcess } from 'node:child_process'
import { lastErrorLine, run, track } from '../media/process'

/**
 * Reads exact frames of a video file for the export, as RGBA.
 *
 * FFmpeg decodes ahead into a pipe while frames are asked for in order.
 * Reversed clips ask backwards: there a short stretch is decoded at a time
 * and handed out from its end.
 */

export interface SourceInfo {
  file: string
  /** Nominal frame rate: frame n is shown at n / fps. */
  fps: number
  width: number
  height: number
  /** Filters that turn the file's colours into full-range RGB ('' = none needed). */
  colour: string
}

/** FFmpeg filters for a file's colours: the matrix the preview's decoder uses, and HDR mapped to SDR. */
export async function colourFilters(ffprobe: string, file: string): Promise<string> {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=color_space,color_transfer,height,pix_fmt', '-of', 'json', file])
  const s = (JSON.parse(stdout.toString('utf8')) as { streams?: { color_space?: string; color_transfer?: string; height?: number; pix_fmt?: string }[] }).streams?.[0]
  if (s?.color_transfer === 'smpte2084' || s?.color_transfer === 'arib-std-b67') return 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=tonemap=mobius:desat=0,zscale=t=bt709:m=gbr:r=pc,format=gbrp'
  if (/^(rgb|bgr|gbr|pal|argb|abgr)/.test(s?.pix_fmt ?? '')) return ''
  const known: Record<string, string> = { bt709: 'bt709', smpte170m: 'bt601', bt470bg: 'bt601', bt2020nc: 'bt2020', smpte240m: 'smpte240m', fcc: 'fcc' }
  // Untagged files: the usual guess by size, the same one the browser's decoder makes.
  return `matrix:${known[s?.color_space ?? ''] ?? ((s?.height ?? 0) < 720 ? 'bt601' : 'bt709')}`
}

/** Frames decoded ahead of the one asked for. */
const AHEAD = 3
/** Bytes kept for a stretch played backwards. */
const BACK_BYTES = 256 * 1024 * 1024

interface Reader {
  child: ChildProcess
  frames: ArrayBuffer[]
  /** Frame number of frames[0]. */
  next: number
  ended: boolean
  error?: string
  wake?: () => void
}

export class FrameSource {
  private reader: Reader | null = null
  private last: { n: number; data: ArrayBuffer } | null = null
  private back = new Map<number, ArrayBuffer>()
  private queue: Promise<unknown> = Promise.resolve()
  private closed = false

  constructor(
    private readonly ffmpeg: string,
    private readonly info: SourceInfo
  ) {}

  /** The picture of frame `n`, or the file's last one when it ends earlier. */
  frame(n: number, backwards = false): Promise<ArrayBuffer> {
    const p = this.queue.then(() => (backwards ? this.behind(n) : this.ahead(n)))
    this.queue = p.catch(() => undefined)
    return p
  }

  private start(n: number, count?: number): Reader {
    this.stop()
    const { file, fps, width, height, colour } = this.info
    const size = width * height * 4
    const matrix = colour.startsWith('matrix:') ? `in_color_matrix=${colour.slice(7)}:` : ''
    const vf = [`fps=${fps}`, ...(colour && !matrix ? [colour] : []), `scale=${width}:${height}:${matrix}flags=bicubic+accurate_rnd+full_chroma_int`, 'format=rgba'].join(',')
    // A little before the frame's time, so rounding in the container can't skip it.
    const args = ['-v', 'error', '-nostdin', '-ss', Math.max(0, (n - 0.3) / fps).toFixed(6), '-i', file, '-map', '0:v:0', '-an', '-sn', '-vf', vf, ...(count ? ['-frames:v', String(count)] : []), '-f', 'rawvideo', 'pipe:1']
    const child = track(spawn(this.ffmpeg, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }))
    const r: Reader = { child, frames: [], next: n, ended: false }
    let buf = new Uint8Array(size)
    let fill = 0
    let stderr = ''
    child.stdout!.on('data', (chunk: Buffer) => {
      let at = 0
      while (at < chunk.length) {
        const take = Math.min(size - fill, chunk.length - at)
        buf.set(chunk.subarray(at, at + take), fill)
        fill += take
        at += take
        if (fill === size) {
          r.frames.push(buf.buffer)
          buf = new Uint8Array(size)
          fill = 0
          r.wake?.()
        }
      }
      if (!count && r.frames.length >= AHEAD) child.stdout!.pause()
    })
    child.stderr!.on('data', (c: Buffer) => (stderr = (stderr + c.toString('utf8')).slice(-8000)))
    const end = (error?: string) => {
      r.ended = true
      r.error ??= error
      r.wake?.()
    }
    child.on('error', (e) => end(e.message))
    child.on('close', (code) => end(code ? lastErrorLine(stderr) || 'The decoder stopped' : undefined))
    this.reader = r
    return r
  }

  private async pull(r: Reader): Promise<ArrayBuffer | null> {
    while (r.frames.length === 0 && !r.ended) await new Promise<void>((done) => (r.wake = done))
    const f = r.frames.shift()
    if (!f) return null
    r.next++
    if (r.frames.length < AHEAD - 1) r.child.stdout!.resume()
    return f
  }

  private async ahead(n: number): Promise<ArrayBuffer> {
    if (this.closed) throw new Error('Canceled')
    if (this.last?.n === n) return this.last.data
    const far = this.info.fps * 3
    let r = this.reader
    // Reading on is cheaper than seeking for short gaps.
    if (!r || n < r.next || n - r.next > far) r = this.start(n)
    for (let data = await this.pull(r); data; data = await this.pull(r)) {
      this.last = { n: r.next - 1, data }
      if (r.next > n) return data
    }
    if (this.closed) throw new Error('Canceled')
    // Past the end: the last picture stays.
    if (this.last && this.last.n < n && n - this.last.n < far) {
      this.last = { n, data: this.last.data }
      return this.last.data
    }
    // Nothing read at all (the clip starts right at the end): look a little earlier.
    for (const step of [1, 12, Math.ceil(far), n]) {
      const from = Math.max(0, n - step)
      const again = this.start(from)
      let best: ArrayBuffer | null = null
      for (let d = await this.pull(again); d; d = await this.pull(again)) {
        best = d
        if (again.next > n) break
      }
      if (best) {
        this.last = { n, data: best }
        return best
      }
      if (again.error) throw new Error(again.error)
      if (from === 0) break
    }
    throw new Error('No picture could be read from this part of the video')
  }

  private async behind(n: number): Promise<ArrayBuffer> {
    const hit = this.back.get(n)
    if (hit) return hit
    if (this.closed) throw new Error('Canceled')
    const count = Math.max(1, Math.min(60, Math.floor(BACK_BYTES / (this.info.width * this.info.height * 4))))
    const from = Math.max(0, n - count + 1)
    this.back.clear()
    const r = this.start(from, n - from + 1)
    let last: ArrayBuffer | null = null
    for (let i = from; i <= n; i++) {
      const d: ArrayBuffer | null = (await this.pull(r)) ?? last
      if (d) this.back.set(i, (last = d))
    }
    this.stop()
    // Nothing there: the clip reaches past the file's last picture.
    return last ?? this.ahead(n)
  }

  private stop(): void {
    const r = this.reader
    this.reader = null
    if (r && !r.ended) r.child.kill('SIGKILL')
  }

  close(): void {
    this.closed = true
    this.stop()
    this.back.clear()
    this.last = null
  }
}
