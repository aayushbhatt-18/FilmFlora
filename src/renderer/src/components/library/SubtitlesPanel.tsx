import { useEffect, useRef, useState } from 'react'
import { DropdownMenu } from 'radix-ui'
import { Captions, ChevronDown, Download, MoveHorizontal, Plus, Trash, Upload } from 'lucide-react'
import type { Clip } from '@shared/project'
import { getStr } from '@engine/properties'
import { parseTime, srtTime } from '@engine/subtitles'
import { TITLE_TEMPLATES } from '@engine/text/templates'
import { clipEnd } from '@engine/timeline'
import { Button, IconButton, menuContentClass, menuItemClass, menuLabelClass, menuSeparatorClass, SearchInput } from '@renderer/components/ui/primitives'
import { addSubtitleAtPlayhead, copyStyleToAll, exportSubtitles, importSubtitleFile, restyleSubtitles, setCueTime, shiftSubtitles, subtitleClips } from '@renderer/features/subtitles'
import { cn } from '@renderer/lib/cn'
import { useEditor } from '@renderer/store/editorStore'

/** A time field: commits on Enter or blur, reverts what isn't a time. */
function TimeField({ value, label, onCommit }: { value: number; label: string; onCommit: (t: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null)
  const shown = srtTime(value).slice(3) // mm:ss,mmm is enough below an hour
  const full = value >= 3600 ? srtTime(value) : shown
  const commit = () => {
    const t = draft === null ? null : parseTime(draft)
    if (t !== null && Math.abs(t - value) > 5e-4) onCommit(t)
    setDraft(null)
  }
  return (
    <input
      aria-label={label}
      value={draft ?? full}
      onFocus={(e) => {
        setDraft(full)
        requestAnimationFrame(() => e.target.select())
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur()
        if (e.key === 'Escape') {
          setDraft(null)
          e.currentTarget.blur()
        }
      }}
      className={cn(
        'h-6 w-[74px] rounded border bg-panel-2 px-1 text-center font-mono text-[11px] tabular-nums text-fg-muted outline-none focus:border-accent focus:text-fg',
        draft !== null && parseTime(draft) === null ? 'border-danger' : 'border-transparent hover:border-line'
      )}
    />
  )
}

function CueRow({ clip, index, active, selected }: { clip: Clip; index: number; active: boolean; selected: boolean }) {
  const a = useEditor.getState()
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: 'nearest' })
  }, [active])
  return (
    <div
      ref={ref}
      data-cue={clip.id}
      data-active={active}
      onClick={() => {
        a.selectClip(clip.id)
        a.seek(clip.start)
      }}
      className={cn('group flex flex-col gap-1 rounded-md border p-2 transition-colors', selected ? 'border-accent bg-accent/10' : active ? 'border-accent/40 bg-raised' : 'border-line-soft bg-panel-2 hover:border-line')}
    >
      <div className="flex items-center gap-1">
        <span className="w-6 text-[11px] tabular-nums text-fg-dim">{index + 1}</span>
        <TimeField value={clip.start} label={`Subtitle ${index + 1} start`} onCommit={(t) => setCueTime(clip.id, 'start', t)} />
        <span className="text-[11px] text-fg-dim">→</span>
        <TimeField value={clipEnd(clip)} label={`Subtitle ${index + 1} end`} onCommit={(t) => setCueTime(clip.id, 'end', t)} />
        <span className="ml-auto opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
          <IconButton
            label="Delete subtitle"
            size="sm"
            onClick={(e) => {
              e.stopPropagation()
              a.edit((seq) => ({ clips: seq.clips.filter((c) => c.id !== clip.id) }))
            }}
          >
            <Trash size={13} />
          </IconButton>
        </span>
      </div>
      <textarea
        aria-label={`Subtitle ${index + 1} text`}
        value={getStr(clip, 'text')}
        rows={Math.min(4, getStr(clip, 'text').split('\n').length)}
        onChange={(e) => a.setClipProp(clip.id, 'text', e.target.value)}
        className="w-full resize-none rounded border border-transparent bg-transparent px-1 py-0.5 text-[12.5px] leading-snug text-fg outline-none hover:border-line focus:border-accent focus:bg-panel"
      />
    </div>
  )
}

const CAPTION_STYLES = TITLE_TEMPLATES.filter((t) => t.category === 'Subtitles')

export function SubtitlesPanel() {
  const sequence = useEditor((s) => s.sequence)
  const selected = useEditor((s) => s.selectedClipIds)
  // Only the id of the subtitle under the playhead, so rows don't re-render on every frame.
  const activeId = useEditor((s) => subtitleClips(s.sequence).find((c) => s.playhead >= c.start - 1e-6 && s.playhead < clipEnd(c) - 1e-6)?.id)
  const openDialog = useEditor((s) => s.openDialog)
  const [search, setSearch] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const replaceRef = useRef(false)
  const all = subtitleClips(sequence)
  const q = search.trim().toLowerCase()
  const list = all.map((clip, index) => ({ clip, index })).filter(({ clip }) => !q || getStr(clip, 'text').toLowerCase().includes(q))
  const selectedCue = all.find((c) => selected.includes(c.id))

  const pick = (replace: boolean) => {
    replaceRef.current = replace
    fileRef.current?.click()
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <input
        ref={fileRef}
        type="file"
        accept=".srt,.vtt"
        data-testid="subtitle-file"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void importSubtitleFile(f, replaceRef.current)
        }}
      />
      <div className="flex shrink-0 flex-wrap items-center gap-1.5 p-2">
        <Button variant="primary" onClick={addSubtitleAtPlayhead}>
          <Plus size={13} /> Add
        </Button>
        <Button variant="secondary" onClick={() => openDialog('captions')}>
          <Captions size={13} /> Auto captions
        </Button>
        <Button variant="secondary" onClick={() => pick(false)}>
          <Upload size={13} /> Import
        </Button>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button variant="secondary" disabled={all.length === 0}>
              Style <ChevronDown size={12} />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className={cn(menuContentClass, 'overflow-y-auto')} style={{ maxHeight: 'var(--radix-dropdown-menu-content-available-height)' }}>
              <DropdownMenu.Label className={menuLabelClass}>For all subtitles</DropdownMenu.Label>
              {selectedCue && (
                <DropdownMenu.Item className={menuItemClass} onSelect={() => copyStyleToAll(selectedCue.id)}>
                  Same as the selected one
                </DropdownMenu.Item>
              )}
              {CAPTION_STYLES.map((t) => (
                <DropdownMenu.Item key={t.id} className={menuItemClass} onSelect={() => restyleSubtitles(t.id)}>
                  {t.name}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <Button variant="secondary" disabled={all.length === 0}>
              More <ChevronDown size={12} />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end" sideOffset={4} className={menuContentClass}>
              <DropdownMenu.Item className={menuItemClass} onSelect={() => void exportSubtitles('srt')}>
                <Download size={13} /> Export as SRT…
              </DropdownMenu.Item>
              <DropdownMenu.Item className={menuItemClass} onSelect={() => void exportSubtitles('vtt')}>
                <Download size={13} /> Export as WebVTT…
              </DropdownMenu.Item>
              <DropdownMenu.Item className={menuItemClass} onSelect={() => pick(true)}>
                <Upload size={13} /> Replace all from a file…
              </DropdownMenu.Item>
              <DropdownMenu.Separator className={menuSeparatorClass} />
              {[-1, -0.1, 0.1, 1].map((d) => (
                <DropdownMenu.Item key={d} className={menuItemClass} onSelect={() => shiftSubtitles(d)}>
                  <MoveHorizontal size={13} /> Shift all by {d > 0 ? '+' : '−'}
                  {Math.abs(d)} s
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      </div>
      {all.length > 0 && (
        <div className="shrink-0 px-2 pb-2">
          <SearchInput value={search} onChange={setSearch} placeholder="Search subtitles" />
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-2 pb-3" data-testid="subtitle-list">
        {list.map(({ clip, index }) => (
          <CueRow key={clip.id} clip={clip} index={index} active={clip.id === activeId} selected={selected.includes(clip.id)} />
        ))}
        {list.length === 0 && (
          <div className="flex flex-1 flex-col items-center justify-center gap-1 px-6 text-center text-[12px] text-fg-dim">
            {q ? (
              <>No subtitles contain “{search}”</>
            ) : (
              <>
                <Captions size={26} className="mb-1" />
                <span className="text-fg-muted">No subtitles yet</span>
                <span>Add one at the playhead, import an SRT or VTT file, or let Auto captions write them.</span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
