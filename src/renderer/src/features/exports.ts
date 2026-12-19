import { create } from 'zustand'
import { type ExportFinished, type ExportSettings } from '@shared/export'
import type { MediaAsset, Sequence } from '@shared/project'
import { newId } from '@engine/ids'
import { sequenceDuration } from '@engine/timeline'
import { runExport, type ExportJob } from '@renderer/lib/export/run'
import { useEditor } from '@renderer/store/editorStore'
import { compoundsReady } from './compound'
import { soundsReady } from './sounds'
import { Canceled, ipcMessage, runTask } from './tasks'

/** The render queue: exports run one after another, in the background, from a copy of the project as it was. */

export interface QueuedExport extends ExportJob {
  id: string
  status: 'waiting' | 'running' | 'done' | 'failed' | 'canceled'
  /** 0..1 */
  progress: number
  stage: string
  /** Frames per second, and seconds left. */
  speed?: number
  eta?: number
  encoder?: string
  error?: string
  /** Something worth knowing about a finished export. */
  note?: string
  result?: ExportFinished
  seconds?: number
}

export const useExports = create<{ jobs: QueuedExport[] }>()(() => ({ jobs: [] }))
const aborts = new Map<string, AbortController>()
const patch = (id: string, p: Partial<QueuedExport>) => useExports.setState((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...p } : j)) }))
const toast = (text: string, kind: 'success' | 'warning') => useEditor.getState().pushToast(text, kind)

export const exportsPending = (): QueuedExport[] => useExports.getState().jobs.filter((j) => j.status === 'waiting' || j.status === 'running')

/** Media that waiting and running exports still read. */
export function mediaInExports(): Set<string> {
  return new Set(exportsPending().flatMap((j) => j.media.map((m) => m.id)))
}

/** The in/out range, or the whole timeline. */
export function exportRange(whole: boolean): { from: number; to: number } {
  const { inPoint, outPoint, sequence } = useEditor.getState()
  const end = sequenceDuration(sequence)
  return whole ? { from: 0, to: end } : { from: Math.min(end, inPoint ?? 0), to: Math.min(end, outPoint ?? end) }
}

export async function queueExport(o: { name: string; folder: string; settings: ExportSettings; whole: boolean }): Promise<void> {
  await compoundsReady()
  const s = useEditor.getState()
  const job: QueuedExport = { id: newId('export'), name: o.name.trim() || s.projectName, folder: o.folder, settings: o.settings, ...exportRange(o.whole), seq: s.sequence, media: s.media, status: 'waiting', progress: 0, stage: 'Waiting' }
  useExports.setState((q) => ({ jobs: [...q.jobs, job] }))
  void pump()
}

let busy = false
async function pump(): Promise<void> {
  if (busy) return
  busy = true
  try {
    for (;;) {
      const job = useExports.getState().jobs.find((j) => j.status === 'waiting')
      if (!job) return
      await runJob(job)
    }
  } finally {
    busy = false
  }
}

/**
 * The media as it is now: sound that was still being prepared when the export
 * was queued is waited for. Refuses when a file the timeline shows is missing.
 */
async function liveMedia(seq: Sequence, queued: MediaAsset[], signal: AbortSignal): Promise<MediaAsset[]> {
  const gone = missingIn(seq, queued)
  if (gone.length > 0) throw new Error(`${gone.length === 1 ? `"${gone[0]}" is` : `${gone.length} files are`} missing. Open the Media tab and locate ${gone.length === 1 ? 'it' : 'them'} first`)
  await soundsReady(seq, signal)
  const now = new Map(useEditor.getState().media.map((m) => [m.id, m]))
  return queued.map((m) => ({ ...m, audio: m.audio ?? now.get(m.id)?.audio }))
}

/** Names of files a timeline uses that could not be found. */
export function missingIn(seq: Sequence, media: MediaAsset[], seen = new Set<string>()): string[] {
  const names: string[] = []
  for (const c of seq.clips) {
    const a = c.mediaId && !seen.has(c.mediaId) ? media.find((m) => m.id === c.mediaId) : undefined
    if (!a) continue
    seen.add(a.id)
    if (a.missing) names.push(a.name)
    if (a.compound) names.push(...missingIn(a.compound, media, seen))
  }
  return names
}

async function runJob(job: QueuedExport): Promise<void> {
  const abort = new AbortController()
  aborts.set(job.id, abort)
  const began = performance.now()
  patch(job.id, { status: 'running', stage: 'Preparing', progress: 0 })
  let encoder = ''
  const attempt = (settings: ExportSettings, media: MediaAsset[]) => {
    let start = 0
    let first = 0
    return runExport(
      { ...job, settings, media },
      {
        signal: abort.signal,
        onStage: (stage) => patch(job.id, { stage, ...(stage === 'Rendering' ? {} : { eta: undefined, speed: undefined }) }),
        onEncoder: (name) => patch(job.id, { encoder: (encoder = name) }),
        onProgress: (progress, speed) => {
          const now = performance.now()
          if (speed && !start) {
            start = now
            first = progress
          }
          const eta = speed && progress > first ? ((now - start) / 1000 / (progress - first)) * (1 - progress) : undefined
          patch(job.id, { progress, speed, ...(eta === undefined ? {} : { eta }) })
        }
      }
    )
  }
  try {
    const media = await liveMedia(job.seq, job.media, abort.signal)
    let result: ExportFinished
    let note: string | undefined
    try {
      result = await attempt(job.settings, media)
    } catch (err) {
      const message = ipcMessage(err)
      // The graphics card gave up (driver limits, too many sessions): the software encoder always works.
      if (abort.signal.aborted || !encoder || encoder === 'Software' || /disk is full|written to|could not be (read|prepared)|missing/i.test(message)) throw err
      note = `${encoder} failed, so the software encoder was used.`
      result = await attempt({ ...job.settings, hardware: false }, media)
    }
    patch(job.id, { status: 'done', progress: 1, stage: 'Done', result, note, seconds: (performance.now() - began) / 1000, eta: undefined, speed: undefined })
    toast(`"${result.path.split(/[\\/]/).pop()}" is ready.`, 'success')
  } catch (err) {
    if (abort.signal.aborted) patch(job.id, { status: 'canceled', stage: 'Canceled' })
    else {
      const error = `${ipcMessage(err).replace(/\.$/, '')}.`
      patch(job.id, { status: 'failed', stage: 'Failed', error })
      toast(`The export of "${job.name}" failed. ${error}`, 'warning')
    }
  } finally {
    aborts.delete(job.id)
    // Let go of the project copy.
    if (useExports.getState().jobs.find((j) => j.id === job.id)?.status === 'done') patch(job.id, { media: [] })
  }
}

export function cancelExport(id: string): void {
  const job = useExports.getState().jobs.find((j) => j.id === id)
  if (job?.status === 'waiting') patch(id, { status: 'canceled', stage: 'Canceled' })
  else aborts.get(id)?.abort()
}

/** Puts a failed or canceled export back in the queue. */
export function retryExport(id: string): void {
  patch(id, { status: 'waiting', stage: 'Waiting', progress: 0, error: undefined, eta: undefined, speed: undefined })
  void pump()
}

export const clearFinished = (): void => useExports.setState({ jobs: exportsPending() })

// ------------------------------------------------------------ render preview

/** Renders the in/out range (or everything) to a small file and plays it: exactly what an export will look like. */
export async function renderPreview(): Promise<void> {
  const s = useEditor.getState()
  const { from, to } = exportRange(false)
  if (to - from < 0.01) {
    s.pushToast('There is nothing to render yet.', 'warning')
    return
  }
  s.pause()
  try {
    const url = await runTask('Rendering the preview', async (t) => {
      await compoundsReady()
      const { sequence } = useEditor.getState()
      const media = await liveMedia(sequence, useEditor.getState().media, t.signal)
      const settings: ExportSettings = { format: 'mp4', codec: 'h264', size: Math.min(720, sequence.resolution.width, sequence.resolution.height), fps: sequence.fps, rate: { mode: 'quality', level: 'High' }, audioKbps: 192, hardware: true }
      const r = await runExport({ name: 'preview', folder: null, settings, seq: sequence, media, from, to }, { signal: t.signal, onProgress: (p) => t.progress(p), onStage: () => undefined })
      return r.url!
    })
    useEditor.setState({ renderedPreview: url })
    useEditor.getState().openDialog('rendered')
  } catch (err) {
    if (!(err instanceof Canceled)) toast(`The preview could not be rendered. ${ipcMessage(err).replace(/\.$/, '')}.`, 'warning')
  }
}
