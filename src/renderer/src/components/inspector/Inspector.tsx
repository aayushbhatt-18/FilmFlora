import { useEffect } from 'react'
import { DropdownMenu } from 'radix-ui'
import { ArrowLeftRight, AudioLines, ChevronDown, Image, Sticker, Trash2, Type, Video } from 'lucide-react'
import type { Clip, ClipKind } from '@shared/project'
import { formatTimecode } from '@engine/timecode'
import { useEditor, selectActiveItem, selectPrimaryClip } from '@renderer/store/editorStore'
import { Button, menuContentClass, menuItemClass, TabStrip } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'
import { setPrefs, usePrefs } from '@renderer/lib/prefs'
import { ColorTab } from './ColorTab'
import { TransitionCard } from './EffectsSection'
import { AnimationTab, AudioTab, ProjectInfo, SpeedTab, TextTab, VideoTab } from './tabs'

type TabId = 'video' | 'audio' | 'color' | 'speed' | 'animation' | 'text'
const LABELS: Record<TabId, string> = { video: 'Video', audio: 'Audio', color: 'Color', speed: 'Speed', animation: 'Animation', text: 'Text' }

function tabsFor(kind: ClipKind, hasAudio: boolean): TabId[] {
  switch (kind) {
    case 'video':
      return hasAudio ? ['video', 'audio', 'color', 'speed', 'animation'] : ['video', 'color', 'speed', 'animation']
    case 'image':
      return ['video', 'color', 'animation']
    case 'sticker':
      return ['video', 'animation']
    case 'title':
      return ['text', 'animation']
    case 'audio':
      return ['audio', 'speed']
  }
}

const KIND_ICON = { video: Video, image: Image, audio: AudioLines, title: Type, sticker: Sticker } as const

export function Inspector() {
  const clip = useEditor(selectPrimaryClip)
  // A video and its sound count as one.
  const selectedCount = useEditor((s) => {
    const ids = new Set(s.selectedClipIds)
    return s.sequence.clips.filter((c) => ids.has(c.id) && !(c.kind === 'audio' && c.linkedId && ids.has(c.linkedId))).length
  })
  const transitionClip = useEditor((s) => {
    const item = selectActiveItem(s)
    return item?.kind === 'transition' ? s.sequence.clips.find((c) => c.id === item.clipId) : undefined
  })
  const audioPartner = useEditor((s) => {
    const c = selectPrimaryClip(s)
    return c?.kind === 'video' && c.linkedId ? s.sequence.clips.find((x) => x.id === c.linkedId) : undefined
  })
  const inspectorTab = useEditor((s) => s.inspectorTab) as TabId
  const setInspectorTab = useEditor((s) => s.setInspectorTab)
  const saveCustomPreset = useEditor((s) => s.saveCustomPreset)
  const resetClipProps = useEditor((s) => s.resetClipProps)
  const fps = useEditor((s) => s.sequence.fps)

  const tabs = clip ? tabsFor(clip.kind, !!audioPartner) : []
  const active: TabId | undefined = tabs.includes(inspectorTab) ? inspectorTab : tabs[0]

  // Keep the stored tab valid so toolbar shortcuts (Speed, Color…) land correctly.
  useEffect(() => {
    if (active && active !== inspectorTab && !tabs.includes(inspectorTab)) setInspectorTab(active)
  }, [active, inspectorTab, tabs, setInspectorTab])

  if (!clip && transitionClip?.transitionIn) {
    return (
      <Shell
        title={
          <span className="flex min-w-0 items-center gap-2">
            <ArrowLeftRight size={14} className="shrink-0 text-accent" />
            <span className="truncate">{transitionClip.transitionIn.name}</span>
          </span>
        }
        meta={`into ${transitionClip.name}`}
      >
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          <TransitionCard clip={transitionClip} />
          <p className="px-1 pt-2 text-[11px] leading-snug text-fg-dim">Pick another transition in the library to replace this one. Press Delete to remove it.</p>
        </div>
      </Shell>
    )
  }
  if (!clip) {
    return (
      <Shell title="Properties">
        <ProjectInfo />
      </Shell>
    )
  }

  const Icon = KIND_ICON[clip.kind]
  const audioTarget: Clip = clip.kind === 'audio' ? clip : (audioPartner ?? clip)
  const multi = selectedCount > 1

  return (
    <Shell
      title={
        <span className="flex min-w-0 items-center gap-2">
          <Icon size={14} className="shrink-0 text-accent" />
          <span className="truncate">{clip.name}</span>
          {multi && <span className="shrink-0 rounded bg-raised px-1.5 text-[10px] text-fg-muted">+{selectedCount - 1} more</span>}
        </span>
      }
      meta={`${formatTimecode(clip.start, fps)} · ${clip.duration.toFixed(2)}s`}
    >
      <TabStrip tabs={tabs.map((t) => ({ id: t, label: LABELS[t] }))} value={active!} onChange={setInspectorTab} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {active === 'video' && <VideoTab clip={clip} />}
        {active === 'audio' && <AudioTab clip={audioTarget} />}
        {active === 'color' && <ColorTab clip={clip} />}
        {active === 'speed' && <SpeedTab clip={clip} />}
        {active === 'animation' && <AnimationTab clip={clip} />}
        {active === 'text' && <TextTab clip={clip} />}
      </div>
      <div className="flex h-11 shrink-0 items-center gap-2 border-t border-line px-3">
        <Button variant="ghost" onClick={() => resetClipProps(clip.id, [...Object.keys(clip.props), ...Object.keys(clip.keyframes)])}>
          Reset All
        </Button>
        <CustomPresets clip={clip} />
        <Button variant="secondary" onClick={() => saveCustomPreset(clip.id)}>
          Save as Custom
        </Button>
      </div>
    </Shell>
  )
}

/** Settings saved from other clips of the same kind. */
function CustomPresets({ clip }: { clip: Clip }) {
  const all = usePrefs((s) => s.customPresets)
  const apply = useEditor((s) => s.applyCustomPreset)
  const own = all.filter((p) => p.kind === clip.kind)
  if (own.length === 0) return <span className="ml-auto" />
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="ml-auto flex h-7 items-center gap-1 rounded px-2 text-[12px] text-fg-muted outline-none hover:bg-hover hover:text-fg data-[state=open]:bg-hover">
        Presets <ChevronDown size={13} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" side="top" sideOffset={4} className={cn(menuContentClass, 'max-h-[300px] overflow-y-auto')}>
          {own.map((p) => (
            <DropdownMenu.Item key={p.id} className={menuItemClass} onSelect={() => apply(clip.id, p)}>
              <span className="min-w-0 flex-1 truncate">{p.name}</span>
              <button
                aria-label={`Delete ${p.name}`}
                className="rounded p-0.5 text-fg-dim hover:bg-hover hover:text-danger"
                onClick={(e) => {
                  e.stopPropagation()
                  setPrefs({ customPresets: all.filter((x) => x.id !== p.id) })
                }}
              >
                <Trash2 size={13} />
              </button>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

function Shell({ title, meta, children }: { title: React.ReactNode; meta?: string; children: React.ReactNode }) {
  return (
    <div className="flex h-full min-w-0 flex-col bg-panel">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3 text-[12px] font-medium">
        <div className="min-w-0 grow">{title}</div>
        {meta && <span className="max-w-[55%] shrink-0 truncate font-mono text-[11px] text-fg-dim">{meta}</span>}
      </div>
      {children}
    </div>
  )
}
