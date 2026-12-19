import { create } from 'zustand'
import { newId } from '@engine/ids'
import type { AnalysisResult, AnalysisSpec } from '@shared/analysis'

/** Long-running background work the user can watch and cancel (shown by TaskList). */
export interface Task {
  id: string
  label: string
  /** 0..1, or null while unknown. */
  progress: number | null
  cancel: () => void
}

export const useTasks = create<{ tasks: Task[] }>()(() => ({ tasks: [] }))

const patch = (id: string, p: Partial<Task>) => useTasks.setState((s) => ({ tasks: s.tasks.map((t) => (t.id === id ? { ...t, ...p } : t)) }))

/** Thrown (and silently ignored by `reportError`) when the user cancels. */
export class Canceled extends Error {
  constructor() {
    super('Canceled')
  }
}
export const ipcMessage = (err: unknown): string => (err as Error).message

/** Runs `work` as a visible task. Rejects with Canceled when the user stops it. */
export async function runTask<T>(label: string, work: (t: { id: string; signal: AbortSignal; progress(p: number | null): void; label(l: string): void }) => Promise<T>): Promise<T> {
  const id = newId('task')
  const abort = new AbortController()
  useTasks.setState((s) => ({ tasks: [...s.tasks, { id, label, progress: null, cancel: () => abort.abort() }] }))
  try {
    return await work({ id, signal: abort.signal, progress: (progress) => patch(id, { progress }), label: (l) => patch(id, { label: l }) })
  } catch (err) {
    if (abort.signal.aborted) throw new Canceled()
    throw err
  } finally {
    useTasks.setState((s) => ({ tasks: s.tasks.filter((t) => t.id !== id) }))
  }
}

window.filmflora?.onTaskProgress((p) => patch(p.id, { progress: p.progress }))

/** A video analysis in the main process, as a visible task. */
export function analyzeVideo<K extends AnalysisSpec['kind']>(label: string, mediaId: string, spec: Extract<AnalysisSpec, { kind: K }>): Promise<Extract<AnalysisResult, { kind: K }>> {
  return runTask(label, async (t) => {
    t.signal.addEventListener('abort', () => void window.filmflora.media.cancelAnalysis(t.id))
    return (await window.filmflora.media.analyze(mediaId, spec, t.id)) as Extract<AnalysisResult, { kind: K }>
  })
}
