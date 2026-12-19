import { CircleCheck, Info, TriangleAlert, X } from 'lucide-react'
import { useEditor } from '@renderer/store/editorStore'
import { cn } from '@renderer/lib/cn'

export function Toaster() {
  const toasts = useEditor((s) => s.toasts)
  const dismiss = useEditor((s) => s.dismissToast)
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-[70] flex -translate-x-1/2 flex-col items-center gap-2" aria-live="polite">
      {toasts.map((t) => (
        <div
          key={t.id}
          // Clicks go through to the timeline underneath, except on the button.
          className="ff-toast flex max-w-[520px] items-center gap-2 rounded-md border border-line bg-menu py-2 pl-3 pr-2 text-[12px] text-fg shadow-xl shadow-black/40"
        >
          {t.tone === 'success' && <CircleCheck size={15} className="shrink-0 text-accent" />}
          {t.tone === 'warning' && <TriangleAlert size={15} className="shrink-0 text-warn" />}
          {t.tone === 'info' && <Info size={15} className="shrink-0 text-[#6aa9ff]" />}
          <span className={cn('grow')}>{t.message}</span>
          <button className="pointer-events-auto rounded p-0.5 text-fg-dim hover:bg-hover hover:text-fg" onClick={() => dismiss(t.id)} aria-label="Dismiss">
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  )
}
