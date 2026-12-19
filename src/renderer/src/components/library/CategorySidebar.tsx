import type { ReactNode } from 'react'
import { cn } from '@renderer/lib/cn'

/** Left-hand category list shared by every library tab. */
export function CategorySidebar({
  categories,
  value,
  onChange,
  footer,
  renderLabel,
  onDropOn
}: {
  categories: string[]
  value: string
  onChange: (c: string) => void
  footer?: ReactNode
  /** Custom label for a category key (defaults to the key itself). */
  renderLabel?: (c: string) => ReactNode
  /** Makes categories drop targets (e.g. dragging media onto a folder). Return true if `c` accepts drops. */
  onDropOn?: { accepts: (c: string) => boolean; drop: (c: string, e: React.DragEvent) => void }
}) {
  return (
    <div className="flex w-[124px] shrink-0 flex-col border-r border-line-soft bg-panel-2/60">
      <div className="min-h-0 flex-1 overflow-y-auto py-1.5">
        {categories.map((c) => {
          const droppable = onDropOn?.accepts(c) ?? false
          return (
            <button
              key={c}
              onClick={() => onChange(c)}
              onDragOver={droppable ? (e) => {
                e.preventDefault()
                e.currentTarget.dataset.over = 'true'
              } : undefined}
              onDragLeave={droppable ? (e) => delete e.currentTarget.dataset.over : undefined}
              onDrop={droppable ? (e) => {
                e.preventDefault()
                delete e.currentTarget.dataset.over
                onDropOn!.drop(c, e)
              } : undefined}
              className={cn(
                'flex h-7 w-full items-center truncate px-3 text-left text-[12px] transition-colors data-[over=true]:bg-accent/25 data-[over=true]:text-fg',
                c === value ? 'bg-accent/12 font-medium text-accent' : 'text-fg-muted hover:bg-hover hover:text-fg'
              )}
            >
              <span className="flex min-w-0 items-center gap-1.5 truncate">{renderLabel ? renderLabel(c) : c}</span>
            </button>
          )
        })}
      </div>
      {footer}
    </div>
  )
}
