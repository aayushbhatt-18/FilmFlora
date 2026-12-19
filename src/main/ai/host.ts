import { fork, type ChildProcess } from 'node:child_process'
import type { CutPoint, MaskPicture, MatteSpec, SubjectResult, Transcript, TranscribeOptions } from '@shared/ai'
import { AbortError } from '../media/process'
import type { SamModel, VisionSource } from './vision'

/** Sends work to the AI worker process, starting it when needed and ending it when idle. */

export type AiWork =
  | { type: 'transcribe'; ffmpeg: string; pcm: string; format: readonly string[]; out: string; model: string; options: TranscribeOptions }
  | { type: 'matte'; source: VisionSource; spec: MatteSpec; models: { portrait?: string; object?: SamModel }; dir: string }
  | { type: 'mask'; source: VisionSource; model: SamModel; at: number; points: CutPoint[] }
  | { type: 'subjects'; source: VisionSource; model: string; from: number; to: number; rate: number }
export type AiJob = AiWork & { id: number }
export interface AiReply {
  id: number
  progress?: number
  done?: boolean
  result?: unknown
  error?: string
}
interface Results {
  transcribe: Transcript
  matte: void
  mask: MaskPicture
  subjects: SubjectResult
}
interface Pending {
  job: AiJob
  onProgress?: (p: number) => void
  resolve: (v: unknown) => void
  reject: (e: Error) => void
}

const IDLE_MS = 90_000

export class AiHost {
  private child: ChildProcess | null = null
  private pending = new Map<number, Pending>()
  private nextId = 1
  private idle: NodeJS.Timeout | null = null

  constructor(private readonly script: string) {}

  run<T extends AiWork['type']>(work: Extract<AiWork, { type: T }>, o: { signal?: AbortSignal; onProgress?: (p: number) => void } = {}): Promise<Results[T]> {
    if (o.signal?.aborted) return Promise.reject(new AbortError())
    return new Promise((resolve, reject) => {
      const job = { ...work, id: this.nextId++ } as AiJob
      this.pending.set(job.id, { job, onProgress: o.onProgress, resolve: resolve as (v: unknown) => void, reject })
      o.signal?.addEventListener(
        'abort',
        () => {
          if (!this.pending.delete(job.id)) return
          reject(new AbortError())
          // End the running work; jobs that were only waiting start over in a new process.
          this.stop()
          for (const p of this.pending.values()) this.send(p.job)
        },
        { once: true }
      )
      this.send(job)
    })
  }

  private send(job: AiJob): void {
    if (this.idle) clearTimeout(this.idle)
    this.idle = null
    this.child ??= this.start()
    this.child.send(job)
  }

  private start(): ChildProcess {
    const child = fork(this.script, [], {
      // Electron's own binary, behaving as plain Node.js.
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    })
    child.on('message', (m: AiReply) => {
      const p = this.pending.get(m.id)
      if (!p) return
      if (m.progress !== undefined) return p.onProgress?.(m.progress)
      this.pending.delete(m.id)
      if (m.error !== undefined) p.reject(new Error(m.error))
      else p.resolve(m.result)
      if (this.pending.size === 0) {
        this.idle = setTimeout(() => this.stop(), IDLE_MS)
        this.idle.unref()
      }
    })
    const gone = (why: string) => {
      if (this.child !== child) return
      this.child = null
      for (const p of this.pending.values()) p.reject(new Error(why))
      this.pending.clear()
    }
    child.on('error', (e) => gone(e.message))
    child.on('exit', () => gone('The AI worker stopped unexpectedly. Try again; if it keeps happening, the computer may be short of memory'))
    return child
  }

  /** Ends the process (it starts again with the next job). */
  stop(): void {
    const c = this.child
    this.child = null
    c?.kill('SIGKILL')
  }
}
