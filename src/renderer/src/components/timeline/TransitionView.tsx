import { memo } from 'react'
import { ContextMenu } from 'radix-ui'
import { ArrowLeftRight } from 'lucide-react'
import type { Clip, Track } from '@shared/project'
import { previousClip } from '@engine/effects/applied'
import { selectActiveItem, useEditor } from '@renderer/store/editorStore'
import { menuContentClass, menuItemClass, menuSeparatorClass, Shortcut } from '@renderer/components/ui/primitives'
import { LIBRARY_ITEMS } from '@renderer/lib/library'
import { cn } from '@renderer/lib/cn'
import { focusTransitionDuration } from '@renderer/components/inspector/EffectsSection'
import { pressClip } from './clipGesture'
import { useDropTarget } from './dropTarget'

const DURATIONS = [0.25, 0.5, 1, 1.5, 2, 3]
const POPULAR = LIBRARY_ITEMS.filter((i) => i.kind === 'transition' && i.popular)
/** Narrow transitions stay wide enough to see and click. */
const MIN_WIDTH = 16

interface Props {
  clip: Clip
  track: Track
  pxPerSec: number
}

/**
 * The transition into `clip`, drawn on the timeline from the cut for exactly as
 * long as it plays. It is selected, changed and deleted by itself.
 */
export const TransitionView = memo(function TransitionView({ clip, track, pxPerSec }: Props) {
  const selected = useEditor((s) => s.selectedItem?.kind === 'transition' && s.selectedItem.clipId === clip.id && selectActiveItem(s) !== null)
  const atCut = useEditor((s) => !!previousClip(s.sequence, clip))
  const drop = useDropTarget((s) => (s.target?.kind === 'transition' && s.target.clipId === clip.id ? s.target : null))
  const a = useEditor.getState()
  const tr = clip.transitionIn!
  const width = Math.max(MIN_WIDTH, tr.duration * pxPerSec)
  const length = `${Number(tr.duration.toFixed(2))} s`
  const select = () => a.selectItem({ kind: 'transition', clipId: clip.id })

  const body = (
    <div
      role="button"
      data-transition={clip.id}
      data-preset={tr.presetId}
      data-duration={tr.duration.toFixed(4)}
      aria-label={`${tr.name} transition, ${length}`}
      aria-pressed={selected}
      title={`${tr.name}, ${length}${atCut ? '' : ' (no clip right before it)'}: click to select, drag the right edge to change the length`}
      onPointerDown={(e) => {
        if (e.button !== 0 && e.button !== 2) return
        e.stopPropagation()
        select()
        const resize = e.button === 0 && !track.locked && (e.target as HTMLElement).closest('[data-zone="transition"]')
        if (resize) pressClip(e, clip, 'transition', () => undefined)
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      className={cn(
        'absolute bottom-[3px] top-[18px] z-[4] flex cursor-pointer items-center justify-center gap-1 overflow-hidden rounded-[4px] border px-1 text-[10px] font-medium text-white',
        'bg-[linear-gradient(to_bottom_right,rgba(20,60,105,0.92)_49.5%,rgba(77,163,255,0.85)_50.5%)]',
        selected ? 'border-white ring-2 ring-accent' : 'border-[#8cc4ff] hover:brightness-125',
        !atCut && 'border-dashed',
        drop && 'ring-2 ring-[#ffd166]',
        (track.hidden || track.locked) && 'opacity-50'
      )}
      style={{ left: clip.start * pxPerSec, width }}
    >
      <ArrowLeftRight size={11} className="shrink-0 drop-shadow-[0_1px_1px_#000]" />
      {width > 74 && <span className="truncate [text-shadow:0_1px_2px_#000]">{drop?.label ?? tr.name}</span>}
      {width > 44 && <span className="shrink-0 tabular-nums [text-shadow:0_1px_2px_#000]">{length}</span>}
      {!track.locked && <span data-zone="transition" className="absolute bottom-0 right-0 top-0 w-1.5 cursor-ew-resize hover:bg-white/70" />}
    </div>
  )
  if (track.locked) return body

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{body}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuContentClass}>
          <ContextMenu.Item className={menuItemClass} onSelect={select}>
            Edit Transition
          </ContextMenu.Item>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger className={menuItemClass}>
              Change Duration<Shortcut>▸</Shortcut>
            </ContextMenu.SubTrigger>
            <ContextMenu.Portal>
              <ContextMenu.SubContent className={menuContentClass}>
                {DURATIONS.map((d) => (
                  <ContextMenu.Item key={d} className={menuItemClass} disabled={d > clip.duration / 2} onSelect={() => a.setTransitionDuration(clip.id, d)}>
                    {d} s
                  </ContextMenu.Item>
                ))}
                <ContextMenu.Separator className={menuSeparatorClass} />
                <ContextMenu.Item
                  className={menuItemClass}
                  onSelect={() => {
                    select()
                    focusTransitionDuration()
                  }}
                >
                  Custom…
                </ContextMenu.Item>
              </ContextMenu.SubContent>
            </ContextMenu.Portal>
          </ContextMenu.Sub>
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger className={menuItemClass}>
              Replace Transition<Shortcut>▸</Shortcut>
            </ContextMenu.SubTrigger>
            <ContextMenu.Portal>
              <ContextMenu.SubContent className={menuContentClass}>
                {POPULAR.map((i) => (
                  <ContextMenu.Item key={i.id} className={menuItemClass} disabled={i.presetId === tr.presetId} onSelect={() => a.setTransition(clip.id, i)}>
                    {i.name}
                  </ContextMenu.Item>
                ))}
                <ContextMenu.Separator className={menuSeparatorClass} />
                <ContextMenu.Item
                  className={menuItemClass}
                  onSelect={() => {
                    select()
                    a.setLibraryTab('transitions')
                    a.pushToast(`Double-click a transition in the library to use it instead of "${tr.name}".`, 'info')
                  }}
                >
                  Choose in Library…
                </ContextMenu.Item>
              </ContextMenu.SubContent>
            </ContextMenu.Portal>
          </ContextMenu.Sub>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.removeTransition(clip.id)}>
            Delete Transition<Shortcut action="delete" />
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
})

/** Where a dragged transition would go when the cut has none yet. */
export function TransitionDropMark({ clips, pxPerSec }: { clips: Clip[]; pxPerSec: number }) {
  const target = useDropTarget((s) => (s.target?.kind === 'transition' ? s.target : null))
  const clip = target && clips.find((c) => c.id === target.clipId)
  if (!clip || clip.transitionIn) return null
  return (
    <div
      data-transition-drop
      className="pointer-events-none absolute bottom-[3px] top-[3px] z-[5] flex items-center gap-1 whitespace-nowrap rounded-[4px] border-2 border-[#ffd166] bg-black/70 px-1 text-[10px] font-medium text-[#ffd166]"
      style={{ left: clip.start * pxPerSec - 11 }}
    >
      <ArrowLeftRight size={12} />
      {target.label}
    </div>
  )
}
