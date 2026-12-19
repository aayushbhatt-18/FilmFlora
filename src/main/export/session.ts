import { spawn, type ChildProcess } from 'node:child_process'
import { rmSync } from 'node:fs'
import { mkdir, rename, rm, stat, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { estimateBytes, exportPixels, formatInfo, frameBytes, type ExportRequest } from '@shared/export'
import { lastErrorLine, run, track } from '../media/process'
import { encodeArgs, gifArgs } from './encoder'

/**
 * One running export: FFmpeg reads the rendered frames from a pipe and
 * writes into a ".partial" file that gets its real name only when it is
 * complete, so a canceled or failed export never leaves a broken video.
 */

/** A readable reason instead of FFmpeg's own words. */
export function explain(stderr: string): string {
  if (/no space left|ENOSPC|not enough space/i.test(stderr)) return 'The disk is full'
  if (/permission denied|EACCES|EPERM|EROFS/i.test(stderr)) return 'This folder cannot be written to. Choose another one'
  return lastErrorLine(stderr) || 'The encoder stopped unexpectedly'
}

/** "name", or "name (2)" and so on when that is taken. */
export async function freeName(folder: string, name: string, ext: string): Promise<string> {
  for (let i = 1; ; i++) {
    const file = join(folder, `${i === 1 ? name : `${name} (${i})`}${ext}`)
    if (!(await stat(file).catch(() => null))) return file
  }
}

interface MixFile {
  path: string
  dispose: () => Promise<void>
}

export class ExportSession {
  private child: ChildProcess | null = null
  private stderr = ''
  private done: Promise<void> = Promise.resolve()
  private failed: Error | null = null
  private readonly partial: string
  private written = 0

  private constructor(
    private readonly ffmpeg: string,
    private readonly request: ExportRequest,
    readonly target: string,
    private readonly mix: MixFile | null
  ) {
    const f = request.settings.format
    this.partial = f === 'png' ? `${target}.partial` : `${target.slice(0, -f.length)}partial.${f === 'gif' ? 'mkv' : f}`
  }

  static async start(ffmpeg: string, request: ExportRequest, encoder: string, folder: string, mix: MixFile | null): Promise<ExportSession> {
    const { format } = request.settings
    if (!formatInfo(format).video && !mix) throw new Error('There is no sound to export')
    try {
      await mkdir(folder, { recursive: true })
    } catch (err) {
      throw new Error(explain((err as Error).message))
    }
    const disk = await statfs(folder).catch(() => null)
    const need = estimateBytes(request.settings, request.out, request.seconds)
    if (disk && disk.bavail * disk.bsize < need * 0.6 + 20e6) throw new Error(`There is not enough free space: about ${Math.max(1, Math.round(need / 1e6))} MB are needed`)
    const s = new ExportSession(ffmpeg, request, await freeName(folder, request.name, format === 'png' ? '' : `.${format}`), mix)
    if (format === 'png') await mkdir(s.partial, { recursive: true })
    // FFmpeg reads % in image sequence names as a pattern.
    s.spawn(encodeArgs(request, encoder, mix?.path ?? null, format === 'png' ? join(s.partial.replace(/%/g, '%%'), 'frame_%05d.png') : s.partial))
    return s
  }

  private spawn(args: string[]): void {
    const child = track(spawn(this.ffmpeg, args, { shell: false, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] }))
    this.child = child
    child.stderr!.on('data', (c: Buffer) => (this.stderr = (this.stderr + c.toString('utf8')).slice(-16000)))
    // Writing after FFmpeg quit: the exit code below tells why.
    child.stdin!.on('error', () => undefined)
    this.done = new Promise((resolve, reject) => {
      child.on('error', reject)
      child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(explain(this.stderr)))))
    })
    this.done.catch((e: Error) => (this.failed = e))
  }

  /** Hands over one picture; resolves when there is room for the next one. */
  async frame(data: ArrayBuffer): Promise<void> {
    const { settings, picture, frames } = this.request
    if (data.byteLength !== frameBytes(picture, exportPixels(settings)) || this.written >= frames) throw new Error('Invalid frame')
    if (this.failed) throw this.failed
    this.written++
    const stdin = this.child!.stdin!
    await new Promise<void>((resolve, reject) => {
      stdin.write(Buffer.from(data), (err) => {
        // On failure wait for FFmpeg's own explanation.
        if (err) this.done.then(() => reject(err), reject)
        else resolve()
      })
    })
  }

  async finish(): Promise<{ path: string; bytes: number }> {
    const { format } = this.request.settings
    try {
      if (formatInfo(format).video && this.written === 0) throw new Error('Nothing was rendered')
      this.child!.stdin!.end()
      await this.done
      if (format === 'gif') {
        try {
          await run(this.ffmpeg, gifArgs(this.partial, this.gifPartial))
        } catch (err) {
          throw new Error(explain((err as Error).message))
        }
        await rename(this.gifPartial, this.target)
        await rm(this.partial, { force: true })
      } else await rename(this.partial, this.target)
    } catch (err) {
      await this.cancel()
      throw err
    }
    await this.mix?.dispose()
    const st = await stat(this.target)
    return { path: this.target, bytes: st.size }
  }

  private get gifPartial(): string {
    return `${this.partial.slice(0, -3)}gif`
  }

  async cancel(): Promise<void> {
    this.child?.kill('SIGKILL')
    await this.done.catch(() => undefined)
    for (const f of [this.partial, this.gifPartial]) await rm(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => undefined)
    await this.mix?.dispose()
  }

  /** The app is quitting: there is no time to wait. */
  cancelNow(): void {
    this.child?.kill('SIGKILL')
    for (const f of [this.partial, this.gifPartial, ...(this.mix ? [this.mix.path] : [])]) {
      try {
        rmSync(f, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
      } catch {
        /* still locked: its name says it is partial */
      }
    }
  }

  get folder(): string {
    return dirname(this.target)
  }
}
