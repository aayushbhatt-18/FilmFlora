import { Loader2, X } from 'lucide-react'
import { useTasks } from '@renderer/features/tasks'

/** Background work in progress, in the corner of the window. */
export function TaskList() {
  const tasks = useTasks((s) => s.tasks)
  if (tasks.length === 0) return null
  return (
    <div className="fixed bottom-4 right-4 z-[65] flex w-[260px] flex-col gap-2" role="status" aria-label="Background tasks">
      {tasks.map((t) => (
        <div key={t.id} className="rounded-md border border-line bg-menu px-3 py-2 text-[12px] text-fg shadow-xl shadow-black/40">
          <div className="flex items-center gap-2">
            <Loader2 size={13} className="shrink-0 animate-spin text-accent" />
            <span className="grow truncate">{t.label}</span>
            <span className="tabular-nums text-fg-dim">{t.progress === null ? '' : `${Math.round(t.progress * 100)}%`}</span>
            <button aria-label={`Cancel ${t.label}`} onClick={t.cancel} className="rounded p-0.5 text-fg-dim hover:bg-hover hover:text-fg">
              <X size={13} />
            </button>
          </div>
          <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-[#4a4b52]">
            <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${(t.progress ?? 0) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}
