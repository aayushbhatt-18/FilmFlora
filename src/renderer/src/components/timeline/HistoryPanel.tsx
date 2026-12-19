import { useEffect, useMemo, useRef } from 'react'
import { Popover } from 'radix-ui'
import { History } from 'lucide-react'
import { describeEdit } from '@engine/history'
import { useEditor } from '@renderer/store/editorStore'
import { menuContentClass, Tip } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'

/** Every step of the undo history; clicking one goes there. */
function HistoryList() {
  const past = useEditor((s) => s.past)
  const future = useEditor((s) => s.future)
  const sequence = useEditor((s) => s.sequence)
  const jump = useEditor((s) => s.jumpHistory)
  const labels = useMemo(() => {
    const states = [...past, sequence, ...future]
    return states.map((s, i) => (i === 0 ? (past.length >= 300 ? 'Earliest step kept' : 'Start') : describeEdit(states[i - 1], s)))
  }, [past, future, sequence])
  const now = past.length
  const current = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    // (scrollIntoView returns a Promise in new Chromium versions; an effect must not.)
    void current.current?.scrollIntoView({ block: 'nearest' })
  }, [now])
  return (
    <ol className="max-h-[320px] overflow-y-auto" aria-label="History">
      {labels.map((label, i) => (
        <li key={i}>
          <button
            ref={i === now ? current : undefined}
            aria-current={i === now ? 'step' : undefined}
            onClick={() => jump(i)}
            className={cn('flex h-7 w-full items-center gap-2 rounded px-2 text-left text-[12px] hover:bg-hover', i === now ? 'bg-accent/15 text-accent' : i > now ? 'text-fg-dim' : 'text-fg')}
          >
            <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', i === now ? 'bg-accent' : 'bg-[#5b5c64]')} />
            <span className="truncate">{label}</span>
          </button>
        </li>
      ))}
    </ol>
  )
}

export function HistoryButton() {
  return (
    <Popover.Root>
      <Tip label="History">
        <Popover.Trigger
          aria-label="History"
          className="no-drag inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-fg-muted outline-none hover:bg-hover hover:text-fg focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent data-[state=open]:bg-accent/15 data-[state=open]:text-accent"
        >
          <History size={16} />
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        <Popover.Content side="top" align="start" sideOffset={8} className={cn(menuContentClass, 'w-[280px] p-1.5')}>
          <div className="px-2 pb-1 pt-0.5 text-[11px] uppercase tracking-wide text-fg-dim">History</div>
          <HistoryList />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
