import { ChevronRight, CornerUpLeft } from 'lucide-react'
import { closeCompound } from '@renderer/features/compound'
import { useEditor } from '@renderer/store/editorStore'
import { Button } from '@renderer/components/ui/primitives'

/** Shown while a compound clip is open: where you are, and the way back. */
export function CompoundBar() {
  const parents = useEditor((s) => s.parents)
  if (parents.length === 0) return null
  return (
    <nav aria-label="Open compound clip" className="flex h-8 shrink-0 items-center gap-1 border-b border-line bg-accent/10 px-2 text-[12px]">
      <Button variant="ghost" className="h-6 px-2" onClick={() => closeCompound()}>
        <CornerUpLeft size={13} /> Back
      </Button>
      <button className="rounded px-1.5 text-fg-muted hover:text-fg" onClick={() => closeCompound(0)}>
        Main Timeline
      </button>
      {parents.map((p, i) => (
        <span key={p.assetId} className="flex items-center gap-1">
          <ChevronRight size={12} className="text-fg-dim" />
          {i === parents.length - 1 ? (
            <span className="px-1.5 font-medium text-accent">{p.name}</span>
          ) : (
            <button className="rounded px-1.5 text-fg-muted hover:text-fg" onClick={() => closeCompound(i + 1)}>
              {p.name}
            </button>
          )}
        </span>
      ))}
    </nav>
  )
}
