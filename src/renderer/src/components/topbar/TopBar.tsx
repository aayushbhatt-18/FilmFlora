import { useEffect, useState } from 'react'
import { DropdownMenu, Popover } from 'radix-ui'
import { Check, ChevronDown, Download, Settings } from 'lucide-react'
import type { AspectRatioId } from '@shared/project'
import { ASPECT_PRESETS } from '@shared/project'
import { useExports } from '@renderer/features/exports'
import { useProject } from '@renderer/features/project'
import { useUpdate } from '@renderer/features/updates'
import { useEditor } from '@renderer/store/editorStore'
import { Logo } from '@renderer/components/ui/Logo'
import { AppMenu } from './AppMenu'
import { UpdateButton } from './UpdateButton'
import { Button, IconButton, menuContentClass, menuItemClass, menuSeparatorClass } from '@renderer/components/ui/primitives'
import { cn, isMac } from '@renderer/lib/cn'

const ASPECTS: { id: Exclude<AspectRatioId, 'custom'>; label: string; hint: string }[] = [
  { id: '16:9', label: '16:9', hint: 'Widescreen' },
  { id: '9:16', label: '9:16', hint: 'Portrait · Shorts / Reels' },
  { id: '1:1', label: '1:1', hint: 'Square' },
  { id: '4:5', label: '4:5', hint: 'Social feed' },
  { id: '21:9', label: '21:9', hint: 'Cinema' }
]

function AspectIcon({ w, h }: { w: number; h: number }) {
  const scale = 14 / Math.max(w, h)
  return <span className="inline-block rounded-[2px] border border-current" style={{ width: w * scale, height: h * scale }} />
}

function AspectSelector() {
  const resolution = useEditor((s) => s.sequence.resolution)
  const aspect = useEditor((s) => s.sequence.aspect)
  const setAspect = useEditor((s) => s.setAspect)
  const [customOpen, setCustomOpen] = useState(false)
  const [w, setW] = useState(String(resolution.width))
  const [h, setH] = useState(String(resolution.height))
  useEffect(() => {
    setW(String(resolution.width))
    setH(String(resolution.height))
  }, [resolution])

  const applyCustom = () => {
    const width = Math.round(Number(w))
    const height = Math.round(Number(h))
    if (width >= 16 && height >= 16 && width <= 8192 && height <= 8192) {
      // Encoders need even dimensions.
      setAspect('custom', { width: width - (width % 2), height: height - (height % 2) })
      setCustomOpen(false)
    }
  }

  return (
    <Popover.Root open={customOpen} onOpenChange={setCustomOpen}>
      <DropdownMenu.Root modal={false}>
        <Popover.Anchor asChild>
          <DropdownMenu.Trigger className="no-drag flex h-7 items-center gap-1.5 rounded px-2 text-[12px] text-fg-muted outline-none hover:bg-hover hover:text-fg data-[state=open]:bg-hover">
            <AspectIcon w={resolution.width} h={resolution.height} />
            <span className="tabular-nums">{aspect === 'custom' ? `${resolution.width}×${resolution.height}` : aspect}</span>
            <ChevronDown size={13} />
          </DropdownMenu.Trigger>
        </Popover.Anchor>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={4} className={menuContentClass}>
            {ASPECTS.map((a) => (
              <DropdownMenu.Item key={a.id} className={menuItemClass} onSelect={() => setAspect(a.id)}>
                <span className="flex w-5 justify-center text-fg-muted">
                  <AspectIcon w={ASPECT_PRESETS[a.id].width} h={ASPECT_PRESETS[a.id].height} />
                </span>
                <span className="w-10 tabular-nums">{a.label}</span>
                <span className="text-fg-dim">{a.hint}</span>
                {aspect === a.id && <Check size={13} className="ml-auto text-accent" />}
              </DropdownMenu.Item>
            ))}
            <DropdownMenu.Separator className={menuSeparatorClass} />
            <DropdownMenu.Item className={menuItemClass} onSelect={() => setCustomOpen(true)}>
              <span className="w-5" />
              Custom size…
              {aspect === 'custom' && <Check size={13} className="ml-auto text-accent" />}
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} className={cn(menuContentClass, 'w-[240px] p-3')}>
          <div className="mb-2 text-[12px] font-medium">Custom resolution</div>
          <div className="flex items-center gap-2">
            {[
              [w, setW, 'Width'],
              [h, setH, 'Height']
            ].map(([val, setter, label]) => (
              <label key={label as string} className="flex flex-col gap-1 text-[11px] text-fg-dim">
                {label as string}
                <input
                  value={val as string}
                  onChange={(e) => (setter as (v: string) => void)(e.target.value.replace(/\D/g, ''))}
                  onKeyDown={(e) => e.key === 'Enter' && applyCustom()}
                  className="h-7 w-[90px] rounded border border-line bg-panel-2 px-2 text-[12px] text-fg outline-none focus:border-accent"
                />
              </label>
            ))}
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setCustomOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={applyCustom}>
              Apply
            </Button>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

function ProjectTitle() {
  const projectName = useEditor((s) => s.projectName)
  const setProjectName = useEditor((s) => s.setProjectName)
  const dirty = useEditor((s) => s.dirty)
  const { path, saving, autosavedAt } = useProject()
  const state = saving ? 'Saving…' : dirty ? 'Unsaved changes' : path ? 'Saved' : 'No changes'
  const hint = [path, autosavedAt && `Recovery copy saved at ${new Date(autosavedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`].filter(Boolean).join('\n')
  const [draft, setDraft] = useState(projectName)
  // The Update button needs the room in a narrow window.
  const tight = useUpdate((s) => ['available', 'downloading', 'ready'].includes(s.status))
  useEffect(() => setDraft(projectName), [projectName])

  return (
    <div className="flex min-w-0 items-center gap-2">
      <input
        value={draft}
        aria-label="Project name"
        size={Math.max(8, draft.length)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => setProjectName(draft)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            setDraft(projectName)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
        className={cn('no-drag min-w-0 max-w-[320px] rounded border border-transparent bg-transparent px-1.5 py-0.5 text-center text-[13px] font-medium text-fg outline-none hover:border-line focus:border-accent focus:bg-panel-2', tight && 'max-[1439px]:max-w-[140px]')}
      />
      <span className="flex shrink-0 items-center gap-1 whitespace-nowrap text-[11px] text-fg-dim" title={[tight && state, hint].filter(Boolean).join('\n') || undefined} role="status">
        <span className={cn('h-1.5 w-1.5 rounded-full', dirty ? 'bg-warn' : path ? 'bg-accent' : 'bg-fg-dim')} />
        <span className={tight ? 'max-[1439px]:sr-only' : undefined}>{state}</span>
      </span>
    </div>
  )
}

/** Progress of the running export; opens the queue. */
function ExportProgress() {
  const jobs = useExports((s) => s.jobs)
  const openDialog = useEditor((s) => s.openDialog)
  const job = jobs.find((j) => j.status === 'running')
  if (!job) return null
  const waiting = jobs.filter((j) => j.status === 'waiting').length
  return (
    <button onClick={() => openDialog('export')} title="Show the export queue" className="no-drag flex h-7 items-center gap-2 rounded px-2 text-[11px] tabular-nums text-fg-muted hover:bg-hover hover:text-fg">
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-raised">
        <span className="block h-full rounded-full bg-accent" style={{ width: `${job.progress * 100}%` }} />
      </span>
      {Math.round(job.progress * 100)}%{waiting > 0 && ` +${waiting}`}
    </button>
  )
}

export function TopBar() {
  const openDialog = useEditor((s) => s.openDialog)
  const mac = isMac()

  return (
    <header
      // The name is in the middle of the window while there is room, and gets out of the way of the menus and buttons when there isn't.
      className="drag-region relative grid h-10 shrink-0 grid-cols-[minmax(max-content,1fr)_minmax(0,auto)_minmax(max-content,1fr)] items-center gap-x-3 border-b border-line bg-app"
    >
      {/* Leave room for macOS traffic lights (left) or the Windows/Linux caption buttons (right). */}
      <div className="flex items-center gap-2" style={{ paddingLeft: mac ? 80 : 10 }}>
        <div className="flex items-center gap-2 pr-1">
          <Logo size={20} />
          <span className="text-[13px] font-semibold tracking-tight">FilmFlora</span>
        </div>
        <AppMenu />
      </div>
      <ProjectTitle />
      <div className="flex items-center justify-end gap-1" style={{ paddingRight: mac ? 10 : 146 }}>
        <UpdateButton />
        <AspectSelector />
        <div className="mx-1 h-5 w-px bg-line" />
        <IconButton label="Preferences" onClick={() => openDialog('preferences')}>
          <Settings size={16} />
        </IconButton>
        <ExportProgress />
        <Button variant="primary" className="ml-1 h-7 px-4 font-semibold" onClick={() => openDialog('export')}>
          <Download size={14} />
          Export
        </Button>
      </div>
    </header>
  )
}
