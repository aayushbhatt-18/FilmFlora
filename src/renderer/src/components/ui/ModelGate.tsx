import type { ReactNode } from 'react'
import { Download, HardDriveDownload } from 'lucide-react'
import { modelBytes, modelSpec, type ModelId } from '@shared/ai'
import { cancelDownload, downloadModel, useModels } from '@renderer/features/models'
import { useTasks } from '@renderer/features/tasks'
import { Button } from './primitives'

export const formatMB = (bytes: number): string => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`)

/** Download button or progress of one model. */
export function ModelDownload({ id }: { id: ModelId }) {
  const task = useModels((s) => s.downloads[id])
  const error = useModels((s) => s.errors[id])
  const progress = useTasks((s) => s.tasks.find((t) => t.id === task)?.progress ?? 0)
  const size = modelBytes(modelSpec(id))
  if (task)
    return (
      <div className="flex w-full items-center gap-2">
        <div role="progressbar" aria-label={`Downloading ${modelSpec(id).name}`} aria-valuenow={Math.round(progress * 100)} className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-raised">
          <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${progress * 100}%` }} />
        </div>
        <span className="shrink-0 text-right text-[11px] tabular-nums text-fg-muted">
          {Math.round((progress * size) / 1e6)} of {formatMB(size)}
        </span>
        <Button variant="ghost" onClick={() => cancelDownload(id)}>
          Cancel
        </Button>
      </div>
    )
  return (
    <div className="flex w-full flex-col gap-1.5">
      {error && <p className="text-[11px] leading-snug text-warn">{error}</p>}
      <Button variant="primary" className="self-start" onClick={() => void downloadModel(id)}>
        <Download size={13} /> Download Model ({formatMB(size)})
      </Button>
    </div>
  )
}

/** Shows its children once the model is on this computer, and a download card until then. */
export function ModelGate({ id, children }: { id: ModelId; children?: ReactNode }) {
  const installed = useModels((s) => s.installed?.[id])
  if (installed) return children
  if (installed === undefined) return null
  const m = modelSpec(id)
  return (
    <div data-testid={`model-${id}`} className="m-3 flex flex-col gap-2 rounded-md border border-line bg-panel-2 p-3">
      <div className="flex items-center gap-2 text-[12px] font-medium text-fg">
        <HardDriveDownload size={15} className="text-accent" /> {m.name}
      </div>
      <p className="text-[11px] leading-snug text-fg-muted">This tool needs a one-time download. After that it works offline, and your media never leaves this computer.</p>
      <p className="text-[11px] text-fg-dim">
        {m.source} · {m.license} license · from huggingface.co
      </p>
      <ModelDownload id={id} />
    </div>
  )
}
