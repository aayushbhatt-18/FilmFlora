import { create } from 'zustand'
import { modelSpec, type ModelId } from '@shared/ai'
import { Canceled, ipcMessage, runTask, useTasks } from './tasks'

/** Which AI models are on this computer, and getting the missing ones. */

interface ModelsState {
  /** Null until the first check. */
  installed: Partial<Record<ModelId, boolean>> | null
  /** Running downloads: model → task id. */
  downloads: Partial<Record<ModelId, string>>
  errors: Partial<Record<ModelId, string>>
}
export const useModels = create<ModelsState>()(() => ({ installed: null, downloads: {}, errors: {} }))

export async function refreshModels(): Promise<void> {
  const list = await window.filmflora.ai.models()
  useModels.setState({ installed: Object.fromEntries(list.map((m) => [m.id, m.installed])) })
}
export const hasModel = (id: ModelId): boolean => useModels.getState().installed?.[id] === true

export async function downloadModel(id: ModelId): Promise<void> {
  if (useModels.getState().downloads[id]) return
  const set = (task?: string, error?: string) => useModels.setState((s) => ({ downloads: { ...s.downloads, [id]: task }, errors: { ...s.errors, [id]: error } }))
  try {
    await runTask(`Downloading "${modelSpec(id).name}"`, async (t) => {
      set(t.id)
      t.signal.addEventListener('abort', () => void window.filmflora.ai.cancel(t.id))
      await window.filmflora.ai.download(id, t.id)
    })
    set()
  } catch (err) {
    set(undefined, err instanceof Canceled ? undefined : `${ipcMessage(err)}.`)
  }
  await refreshModels()
}

export function cancelDownload(id: ModelId): void {
  const task = useModels.getState().downloads[id]
  useTasks.getState().tasks.find((t) => t.id === task)?.cancel()
}

export async function removeModel(id: ModelId): Promise<void> {
  await window.filmflora.ai.removeModel(id)
  await refreshModels()
}

if (window.filmflora) void refreshModels().catch(() => undefined)
