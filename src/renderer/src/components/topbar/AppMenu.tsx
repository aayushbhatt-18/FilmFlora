import { DropdownMenu } from 'radix-ui'
import { useShallow } from 'zustand/react/shallow'
import { Check, ChevronRight } from 'lucide-react'
import { checkNow } from '@renderer/features/updates'
import { toggleMixer } from '@renderer/components/audio/Mixer'
import { createCompound } from '@renderer/features/compound'
import { openRecorder } from '@renderer/features/recorder'
import { selectActiveItem, useEditor, type PreviewQuality } from '@renderer/store/editorStore'
import { closeProject, openProject, saveProject, useProject } from '@renderer/features/project'
import { usePrefs } from '@renderer/lib/prefs'
import { shortcutLabel } from '@renderer/lib/shortcuts'
import { menuContentClass, menuItemClass, menuSeparatorClass, Shortcut } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'

type Entry =
  | { type: 'item'; label: string; shortcut?: string; onSelect?: () => void; disabled?: boolean }
  | { type: 'check'; label: string; checked: boolean; shortcut?: string; onSelect: () => void }
  | { type: 'sub'; label: string; items: Entry[] }
  | { type: 'sep' }

const sep: Entry = { type: 'sep' }

function renderEntries(entries: Entry[]) {
  return entries.map((e, i) => {
    switch (e.type) {
      case 'sep':
        return <DropdownMenu.Separator key={i} className={menuSeparatorClass} />
      case 'item':
        return (
          <DropdownMenu.Item key={i} className={menuItemClass} disabled={e.disabled} onSelect={e.onSelect}>
            <span className="w-4" />
            {e.label}
            {e.shortcut && <Shortcut>{e.shortcut}</Shortcut>}
          </DropdownMenu.Item>
        )
      case 'check':
        return (
          <DropdownMenu.CheckboxItem key={i} className={menuItemClass} checked={e.checked} onSelect={e.onSelect}>
            <span className="flex w-4 justify-center">{e.checked && <Check size={13} className="text-accent" />}</span>
            {e.label}
            {e.shortcut && <Shortcut>{e.shortcut}</Shortcut>}
          </DropdownMenu.CheckboxItem>
        )
      case 'sub':
        return (
          <DropdownMenu.Sub key={i}>
            <DropdownMenu.SubTrigger className={cn(menuItemClass, 'data-[state=open]:bg-accent/15')}>
              <span className="w-4" />
              {e.label}
              <ChevronRight size={13} className="ml-auto text-fg-dim" />
            </DropdownMenu.SubTrigger>
            <DropdownMenu.Portal>
              <DropdownMenu.SubContent className={menuContentClass} sideOffset={4}>
                {renderEntries(e.items)}
              </DropdownMenu.SubContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Sub>
        )
    }
  })
}

/** File / Edit / Tools / View / Help menus rendered in the custom title bar. */
export function AppMenu() {
  // Subscribe only to the flags the menus display (not the playhead), and call actions off getState().
  const v = useEditor(
    useShallow((st) => ({
      canUndo: st.past.length > 0,
      canRedo: st.future.length > 0,
      hasSel: st.selectedClipIds.length > 0,
      hasItem: selectActiveItem(st) !== null,
      hasClipboard: st.clipboard.length > 0,
      showGrid: st.showGrid,
      showSafeAreas: st.showSafeAreas,
      snapping: st.snapping,
      previewQuality: st.previewQuality
    }))
  )
  const s = { ...useEditor.getState(), ...v }
  usePrefs((p) => p.shortcuts)
  const recent = useProject((p) => p.recent).filter((p) => !p.missing)
  const { canUndo, canRedo, hasSel } = v
  const qualities: [PreviewQuality, string][] = [
    ['full', 'Full'],
    ['half', '1/2'],
    ['quarter', '1/4']
  ]

  const menus: [string, Entry[]][] = [
    [
      'File',
      [
        { type: 'item', label: 'New Project', shortcut: shortcutLabel('new'), onSelect: () => void closeProject() },
        { type: 'item', label: 'Open Project…', shortcut: shortcutLabel('open'), onSelect: () => void openProject() },
        { type: 'sub', label: 'Open Recent', items: recent.length ? recent.map((p) => ({ type: 'item', label: p.name, onSelect: () => void openProject(p.path) })) : [{ type: 'item', label: 'No recent projects', disabled: true }] },
        sep,
        { type: 'item', label: 'Save Project', shortcut: shortcutLabel('save'), onSelect: () => void saveProject() },
        { type: 'item', label: 'Save Project As…', shortcut: shortcutLabel('saveAs'), onSelect: () => void saveProject(true) },
        sep,
        { type: 'item', label: 'Import Media Files…', shortcut: shortcutLabel('import'), onSelect: () => void s.importMedia('files') },
        { type: 'item', label: 'Import Media Folder…', onSelect: () => void s.importMedia('folder') },
        sep,
        { type: 'item', label: 'Export…', shortcut: shortcutLabel('export'), onSelect: () => s.openDialog('export') },
        sep,
        { type: 'item', label: 'Preferences…', shortcut: shortcutLabel('preferences'), onSelect: () => s.openDialog('preferences') },
        { type: 'item', label: 'Close Project', onSelect: () => void closeProject() }
      ]
    ],
    [
      'Edit',
      [
        { type: 'item', label: 'Undo', shortcut: shortcutLabel('undo'), onSelect: s.undo, disabled: !canUndo },
        { type: 'item', label: 'Redo', shortcut: shortcutLabel('redo'), onSelect: s.redo, disabled: !canRedo },
        sep,
        { type: 'item', label: 'Cut', shortcut: shortcutLabel('cut'), onSelect: s.cutSelection, disabled: !hasSel },
        { type: 'item', label: 'Copy', shortcut: shortcutLabel('copy'), onSelect: s.copySelection, disabled: !hasSel },
        { type: 'item', label: 'Paste', shortcut: shortcutLabel('paste'), onSelect: s.paste, disabled: !v.hasClipboard },
        { type: 'item', label: 'Delete', shortcut: shortcutLabel('delete'), onSelect: () => s.deleteSelected(false), disabled: !hasSel && !v.hasItem },
        { type: 'item', label: 'Ripple Delete', shortcut: shortcutLabel('rippleDelete'), onSelect: () => s.deleteSelected(true), disabled: !hasSel },
        { type: 'item', label: 'Close All Gaps', onSelect: s.closeGaps },
        sep,
        { type: 'item', label: 'Select All', shortcut: shortcutLabel('selectAll'), onSelect: s.selectAll },
        { type: 'item', label: 'Split at Playhead', shortcut: shortcutLabel('split'), onSelect: s.splitAtPlayhead },
        { type: 'item', label: 'Add Marker', shortcut: shortcutLabel('marker'), onSelect: s.addMarker }
      ]
    ],
    [
      'Tools',
      [
        { type: 'item', label: 'Speed…', onSelect: () => s.openInspectorTab('speed') },
        { type: 'item', label: 'Reverse', onSelect: s.toggleReverse, disabled: !hasSel },
        { type: 'item', label: 'Freeze Frame', onSelect: s.freezeFrame, disabled: !hasSel },
        { type: 'item', label: 'Detach Audio', onSelect: s.detachAudio, disabled: !hasSel },
        sep,
        { type: 'item', label: 'Split Screen…', onSelect: () => s.openDialog('split') },
        { type: 'item', label: 'Create Compound Clip', onSelect: createCompound, disabled: !hasSel },
        sep,
        { type: 'item', label: 'Color Correction', onSelect: () => s.openInspectorTab('color') },
        { type: 'item', label: 'Keyframe Animation', onSelect: () => s.openInspectorTab('animation') },
        sep,
        { type: 'item', label: 'Auto Captions…', onSelect: () => s.openDialog('captions') },
        { type: 'item', label: 'Scene Detection…', onSelect: () => s.openDialog('scenes') },
        { type: 'item', label: 'Auto Highlight…', onSelect: () => s.openDialog('highlight') },
        { type: 'item', label: 'Auto Reframe…', onSelect: () => s.openDialog('reframe') },
        { type: 'item', label: 'Text to Speech…', onSelect: () => s.openDialog('speech') },
        { type: 'item', label: 'Silence Detection…', onSelect: () => s.openDialog('silence') },
        { type: 'item', label: 'Auto Beat Sync…', onSelect: () => s.openDialog('beats') },
        { type: 'item', label: 'Record Voiceover…', onSelect: () => openRecorder('voice') },
        { type: 'item', label: 'Audio Mixer', onSelect: toggleMixer }
      ]
    ],
    [
      'View',
      [
        { type: 'check', label: 'Show Grid', checked: s.showGrid, onSelect: s.toggleGrid },
        { type: 'check', label: 'Show Safe Areas', checked: s.showSafeAreas, onSelect: s.toggleSafeAreas },
        { type: 'check', label: 'Snapping', checked: s.snapping, shortcut: shortcutLabel('snapping'), onSelect: s.toggleSnapping },
        sep,
        { type: 'item', label: 'Zoom In Timeline', shortcut: shortcutLabel('zoomIn'), onSelect: () => s.zoomBy(1.25) },
        { type: 'item', label: 'Zoom Out Timeline', shortcut: shortcutLabel('zoomOut'), onSelect: () => s.zoomBy(0.8) },
        { type: 'item', label: 'Fit Timeline to Window', shortcut: shortcutLabel('fit'), onSelect: s.fitTimeline },
        sep,
        {
          type: 'sub',
          label: 'Preview Quality',
          items: qualities.map(([q, label]) => ({ type: 'check', label, checked: s.previewQuality === q, onSelect: () => s.setPreviewQuality(q) }))
        },
        sep,
        { type: 'item', label: 'Reset Panel Layout', onSelect: s.resetLayout }
      ]
    ],
    [
      'Help',
      [
        { type: 'item', label: 'Keyboard Shortcuts', shortcut: shortcutLabel('shortcuts'), onSelect: () => s.openDialog('shortcuts') },
        { type: 'item', label: 'Open Logs Folder', onSelect: () => void window.filmflora.app.showLogs() },
        { type: 'item', label: 'Check for Updates…', onSelect: () => void checkNow() },
        { type: 'item', label: 'About FilmFlora', onSelect: () => s.openDialog('about') }
      ]
    ]
  ]

  return (
    <nav className="no-drag flex items-center">
      {menus.map(([name, entries]) => (
        <DropdownMenu.Root key={name} modal={false}>
          <DropdownMenu.Trigger className="h-7 rounded px-2.5 text-[12px] text-fg-muted outline-none hover:bg-hover hover:text-fg data-[state=open]:bg-hover data-[state=open]:text-fg">
            {name}
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="start" sideOffset={4} className={menuContentClass}>
              {renderEntries(entries)}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ))}
    </nav>
  )
}
