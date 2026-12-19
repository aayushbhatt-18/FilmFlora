import { ContextMenu } from 'radix-ui'
import { WandSparkles } from 'lucide-react'
import type { Clip } from '@shared/project'
import { useEditor } from '@renderer/store/editorStore'
import { menuContentClass, menuItemClass, menuSeparatorClass, Shortcut } from '@renderer/components/ui/primitives'
import { revealSection } from '@renderer/components/ui/reveal'
import { cn } from '@renderer/lib/cn'

/** Selects an applied effect and shows its settings. */
function editEffect(clip: Clip, presetId: string): void {
  const s = useEditor.getState()
  s.selectItem({ kind: 'effect', clipId: clip.id, presetId })
  s.setInspectorTab('video')
  revealSection('Applied Effects & Filters')
}

/** The next effect picked in the library takes the place of this one. */
function startReplacing(clip: Clip, presetId: string): void {
  const s = useEditor.getState()
  const fx = clip.effects.find((e) => e.presetId === presetId)
  if (!fx) return
  s.selectItem({ kind: 'effect', clipId: clip.id, presetId, replacing: true })
  s.setLibraryTab(fx.category === 'filter' ? 'filters' : 'effects')
  s.pushToast(`Double-click a preset in the library to use it instead of "${fx.name}".`, 'info')
}

const CHIP_W = 74

/** The effects on a clip, named along its bottom edge. Click one to select it; drop another on it to replace it. */
export function EffectChips({ clip, width, active, locked }: { clip: Clip; width: number; active: string | null; locked: boolean }) {
  if (clip.effects.length === 0) return null
  // As many names as fit; the rest are counted.
  const room = Math.max(0, Math.floor((width - 20) / CHIP_W))
  const shown = room >= clip.effects.length ? clip.effects : clip.effects.slice(0, Math.max(0, room - 1))
  const hidden = clip.effects.length - shown.length
  const chip = 'pointer-events-auto flex h-[14px] min-w-0 shrink-0 items-center gap-0.5 rounded-[3px] px-1 text-[9.5px] font-semibold leading-none shadow'
  return (
    <div data-effect-count={clip.effects.length} className="pointer-events-none absolute bottom-0.5 left-2 z-[3] flex max-w-[calc(100%-16px)] gap-0.5">
      {shown.map((fx) => (
        <button
          key={fx.presetId}
          tabIndex={-1}
          data-effect-chip={fx.presetId}
          aria-label={`${fx.name} on ${clip.name}`}
          aria-pressed={active === fx.presetId}
          title={`${fx.name}${fx.disabled ? ' (off)' : ''}: click to edit, Delete to remove`}
          disabled={locked}
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.stopPropagation()
            editEffect(clip, fx.presetId)
          }}
          style={{ maxWidth: CHIP_W - 2 }}
          className={cn(chip, 'bg-accent text-accent-ink hover:bg-accent-hover', fx.disabled && 'opacity-50', active === fx.presetId && 'bg-white text-black ring-1 ring-black hover:bg-white')}
        >
          <WandSparkles size={8} className="shrink-0" />
          <span className="truncate">{fx.name}</span>
        </button>
      ))}
      {hidden > 0 && (
        <span className={cn(chip, 'bg-accent text-accent-ink')} title={clip.effects.map((e) => e.name).join(', ')}>
          <WandSparkles size={8} className="shrink-0" />
          {shown.length ? `+${hidden}` : hidden}
        </span>
      )}
    </div>
  )
}

/** "Effects" in a clip's context menu: each applied effect with what can be done to it. */
export function EffectsMenu({ clip }: { clip: Clip }) {
  const a = useEditor.getState()
  return (
    <ContextMenu.Sub>
      <ContextMenu.SubTrigger className={menuItemClass}>
        Effects<Shortcut>▸</Shortcut>
      </ContextMenu.SubTrigger>
      <ContextMenu.Portal>
        <ContextMenu.SubContent className={menuContentClass}>
          {clip.effects.map((fx) => (
            <ContextMenu.Sub key={fx.presetId}>
              <ContextMenu.SubTrigger className={menuItemClass}>
                {fx.name}
                <Shortcut>▸</Shortcut>
              </ContextMenu.SubTrigger>
              <ContextMenu.Portal>
                <ContextMenu.SubContent className={menuContentClass}>
                  <ContextMenu.Item className={menuItemClass} onSelect={() => editEffect(clip, fx.presetId)}>
                    Edit Effect
                  </ContextMenu.Item>
                  <ContextMenu.Item className={menuItemClass} onSelect={() => a.toggleEffect(clip.id, fx.presetId)}>
                    {fx.disabled ? 'Turn On' : 'Turn Off'}
                  </ContextMenu.Item>
                  <ContextMenu.Item className={menuItemClass} onSelect={() => startReplacing(clip, fx.presetId)}>
                    Replace Effect…
                  </ContextMenu.Item>
                  <ContextMenu.Separator className={menuSeparatorClass} />
                  <ContextMenu.Item className={menuItemClass} onSelect={() => a.removeEffect(clip.id, fx.presetId)}>
                    Remove Effect
                  </ContextMenu.Item>
                </ContextMenu.SubContent>
              </ContextMenu.Portal>
            </ContextMenu.Sub>
          ))}
        </ContextMenu.SubContent>
      </ContextMenu.Portal>
    </ContextMenu.Sub>
  )
}
