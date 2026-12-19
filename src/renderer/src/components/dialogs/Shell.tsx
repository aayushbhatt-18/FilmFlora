import type { ReactNode } from 'react'
import { Dialog } from 'radix-ui'
import { X } from 'lucide-react'
import { useEditor } from '@renderer/store/editorStore'

/** Frame shared by every dialog: title bar, scrolling body, optional footer. */
export function Shell({ title, children, footer, width = 640 }: { title: ReactNode; children: ReactNode; footer?: ReactNode; width?: number }) {
  const close = useEditor((s) => s.closeDialog)
  return (
    <Dialog.Portal>
      <Dialog.Overlay className="fixed inset-0 z-50 bg-black/55" />
      <Dialog.Content
        aria-describedby={undefined}
        className="fixed left-1/2 top-1/2 z-50 flex max-h-[86vh] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-lg border border-line bg-panel shadow-2xl shadow-black/60 outline-none"
        style={{ width }}
      >
        <div className="flex h-11 shrink-0 items-center border-b border-line px-4">
          <Dialog.Title className="text-[13px] font-semibold">{title}</Dialog.Title>
          <button onClick={close} aria-label="Close" className="ml-auto rounded p-1 text-fg-muted hover:bg-hover hover:text-fg">
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer && <div className="flex h-14 shrink-0 items-center gap-2 border-t border-line px-4">{footer}</div>}
      </Dialog.Content>
    </Dialog.Portal>
  )
}
