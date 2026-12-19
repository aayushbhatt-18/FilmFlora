import { spawn, type ChildProcess } from 'node:child_process'

/**
 * Child-process runner for FFmpeg/FFprobe.
 *
 * - Arguments are passed as an array with `shell: false`, so file names with
 *   spaces, quotes, Unicode or shell metacharacters are never interpreted.
 * - Every live child is tracked so the app can kill them all on quit.
 * - An AbortSignal kills the process (used for cancel).
 */

const live = new Set<ChildProcess>()

/** Registers a child so it is killed when the app quits. */
export function track(child: ChildProcess): ChildProcess {
  live.add(child)
  child.on('close', () => live.delete(child))
  child.on('error', () => live.delete(child))
  return child
}

export class ProcessError extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stderr: string
  ) {
    super(message)
    this.name = 'ProcessError'
  }
}

export class AbortError extends Error {
  constructor() {
    super('Canceled')
    this.name = 'AbortError'
  }
}

export interface RunOptions {
  signal?: AbortSignal
  /** Receives stdout chunks as they arrive (stdout is then not buffered). */
  onStdout?: (chunk: Buffer) => void
  /** Max stderr bytes kept for error messages. */
  stderrLimit?: number
}

export interface RunResult {
  stdout: Buffer
  stderr: string
}

export function run(binary: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    if (opts.signal?.aborted) {
      reject(new AbortError())
      return
    }
    const child = spawn(binary, args, { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    live.add(child)
    const out: Buffer[] = []
    let stderr = ''
    const limit = opts.stderrLimit ?? 64 * 1024
    let aborted = false

    const onAbort = () => {
      aborted = true
      child.kill('SIGKILL')
    }
    opts.signal?.addEventListener('abort', onAbort, { once: true })

    child.stdout!.on('data', (chunk: Buffer) => (opts.onStdout ? opts.onStdout(chunk) : out.push(chunk)))
    child.stderr!.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8')
      if (stderr.length > limit) stderr = stderr.slice(-limit)
    })
    child.on('error', (err) => {
      live.delete(child)
      opts.signal?.removeEventListener('abort', onAbort)
      reject(err)
    })
    child.on('close', (code) => {
      live.delete(child)
      opts.signal?.removeEventListener('abort', onAbort)
      if (aborted) reject(new AbortError())
      else if (code === 0) resolve({ stdout: Buffer.concat(out), stderr })
      else reject(new ProcessError(lastErrorLine(stderr) || `Exited with code ${code}`, code, stderr))
    })
  })
}

/** The most informative line of FFmpeg's stderr (it prints the real error last). */
export function lastErrorLine(stderr: string): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  return lines[lines.length - 1] ?? ''
}

/** Kills every running FFmpeg/FFprobe child (call on app quit). */
export function killAllProcesses(): void {
  for (const child of live) child.kill('SIGKILL')
  live.clear()
}

export function liveProcessCount(): number {
  return live.size
}
