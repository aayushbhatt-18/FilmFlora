import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import { Button, IconButton, SearchInput } from '@renderer/components/ui/primitives'
import { cn, isMac } from '@renderer/lib/cn'
import { usePrefs } from '@renderer/lib/prefs'
import { assignShortcut, clearShortcut, comboLabel, comboOf, keysOf, MOUSE_HELP, resetShortcuts, SHORTCUTS, type ShortcutGroup } from '@renderer/lib/shortcuts'
import { Shell } from './Shell'

const GROUPS: ShortcutGroup[] = ['Playback', 'Editing', 'Timeline', 'Project']

/** Lists every shortcut; click one and press new keys to change it. */
export function ShortcutsDialog() {
  const changed = usePrefs((s) => s.shortcuts)
  const [search, setSearch] = useState('')
  const [recording, setRecording] = useState<string | null>(null)
  const [note, setNote] = useState('')

  useEffect(() => {
    if (!recording) return
    const onKey = (e: KeyboardEvent) => {
      // Nothing else may react: not the dialog (Escape) and not the editor.
      e.preventDefault()
      e.stopImmediatePropagation()
      if (e.key === 'Escape') return setRecording(null)
      const combo = comboOf(e)
      if (!combo) return
      const r = assignShortcut(recording, combo)
      setNote(r.error ?? (r.takenFrom ? `${comboLabel(combo)} was used for "${r.takenFrom.action}", which has lost it.` : ''))
      setRecording(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [recording])

  const q = search.trim().toLowerCase()
  const shown = SHORTCUTS.filter((s) => !q || s.action.toLowerCase().includes(q) || keysOf(s.id).some((k) => comboLabel(k).toLowerCase().includes(q)))
  return (
    <Shell
      title="Keyboard Shortcuts"
      width={720}
      footer={
        <>
          <span className="text-[11px] text-fg-dim" role="status">
            {note || 'Click a shortcut, then press the new keys.'}
          </span>
          <Button
            className="ml-auto"
            disabled={Object.keys(changed).length === 0}
            onClick={() => {
              resetShortcuts()
              setNote('')
            }}
          >
            Reset All
          </Button>
        </>
      }
    >
      <div className="px-4 pt-3">
        <SearchInput value={search} onChange={setSearch} placeholder="Search shortcuts" />
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 p-4">
        {GROUPS.map((g) => {
          const rows = shown.filter((s) => s.group === g)
          if (rows.length === 0) return null
          return (
            <div key={g}>
              <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-dim">{g}</div>
              {rows.map((s) => (
                <div key={s.id} data-shortcut={s.id} className="group flex min-h-8 items-center gap-2 border-b border-line-soft py-1 text-[12px]">
                  <span className="grow text-fg-muted">{s.action}</span>
                  {recording !== s.id && keysOf(s.id).length > 0 && (
                    <IconButton label="Remove shortcut" size="sm" className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100" onClick={() => clearShortcut(s.id)}>
                      <X size={12} />
                    </IconButton>
                  )}
                  <button
                    aria-label={`Change the shortcut for ${s.action}`}
                    onClick={() => {
                      setNote('')
                      setRecording(recording === s.id ? null : s.id)
                    }}
                    className={cn('min-w-[64px] shrink-0 rounded border px-1.5 py-0.5 text-center font-mono text-[10px]', recording === s.id ? 'border-accent bg-accent/15 text-accent' : 'border-line bg-panel-2 text-fg hover:border-accent/70', changed[s.id] && recording !== s.id && 'border-accent/50')}
                  >
                    {recording === s.id ? 'Press keys…' : keysOf(s.id).map(comboLabel).join(' / ') || 'None'}
                  </button>
                </div>
              ))}
            </div>
          )
        })}
        {!q && (
          <div className="col-span-2">
            <div className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-dim">Mouse</div>
            <div className="grid grid-cols-2 gap-x-6">
              {MOUSE_HELP.map(([keys, what]) => (
                <div key={keys} className="flex min-h-8 items-center gap-2 border-b border-line-soft py-1 text-[12px]">
                  <span className="grow text-fg-muted">{what}</span>
                  <span className="shrink-0 text-[11px] text-fg">{isMac() ? keys.replace('Ctrl', '⌘') : keys}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </Shell>
  )
}
