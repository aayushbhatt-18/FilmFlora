import { isMac } from './cn'
import { prefs, setPrefs, usePrefs } from './prefs'

/**
 * Keyboard shortcuts. A combination is written like `Mod+Shift+Z`, where Mod
 * is Ctrl (⌘ on macOS). What each action does is in hooks/useShortcuts.ts.
 */
export type ShortcutGroup = 'Playback' | 'Editing' | 'Timeline' | 'Project'
export interface ShortcutDef {
  id: string
  group: ShortcutGroup
  action: string
  keys: string[]
}

const d = (group: ShortcutGroup, id: string, action: string, ...keys: string[]): ShortcutDef => ({ group, id, action, keys })
export const SHORTCUTS = [
  d('Playback', 'play', 'Play / Pause', 'Space'),
  d('Playback', 'shuttleBack', 'Play backward (again = faster)', 'J'),
  d('Playback', 'pause', 'Pause', 'K'),
  d('Playback', 'shuttleForward', 'Play forward (again = faster)', 'L'),
  d('Playback', 'prevFrame', 'Previous frame', 'ArrowLeft'),
  d('Playback', 'nextFrame', 'Next frame', 'ArrowRight'),
  d('Playback', 'back10', 'Back 10 frames', 'Shift+ArrowLeft'),
  d('Playback', 'forward10', 'Forward 10 frames', 'Shift+ArrowRight'),
  d('Playback', 'start', 'Go to start', 'Home'),
  d('Playback', 'end', 'Go to end', 'End'),
  d('Playback', 'markIn', 'Mark in', 'I'),
  d('Playback', 'markOut', 'Mark out', 'O'),
  d('Playback', 'clearInOut', 'Clear in / out', 'Alt+X'),
  d('Editing', 'split', 'Split at playhead', 'Mod+B'),
  d('Editing', 'delete', 'Delete the selection', 'Delete', 'Backspace'),
  d('Editing', 'rippleDelete', 'Ripple Delete', 'Shift+Delete', 'Shift+Backspace'),
  d('Editing', 'undo', 'Undo', 'Mod+Z'),
  d('Editing', 'redo', 'Redo', 'Mod+Y', 'Mod+Shift+Z'),
  d('Editing', 'copy', 'Copy', 'Mod+C'),
  d('Editing', 'cut', 'Cut', 'Mod+X'),
  d('Editing', 'paste', 'Paste', 'Mod+V'),
  d('Editing', 'selectAll', 'Select All', 'Mod+A'),
  d('Timeline', 'zoomIn', 'Zoom in', '+', '='),
  d('Timeline', 'zoomOut', 'Zoom out', '-', '_'),
  d('Timeline', 'fit', 'Fit timeline', 'Shift+Z'),
  d('Timeline', 'marker', 'Add marker', 'M'),
  d('Timeline', 'snapping', 'Snapping', 'N'),
  d('Project', 'new', 'New Project', 'Mod+N'),
  d('Project', 'open', 'Open Project…', 'Mod+O'),
  d('Project', 'save', 'Save Project', 'Mod+S'),
  d('Project', 'saveAs', 'Save Project As…', 'Mod+Shift+S'),
  d('Project', 'import', 'Import Media Files…', 'Mod+I'),
  d('Project', 'export', 'Export…', 'Mod+E'),
  d('Project', 'preferences', 'Preferences…', 'Mod+,'),
  d('Project', 'shortcuts', 'Keyboard Shortcuts', 'Mod+/')
]

/** Things done with the mouse, listed with the shortcuts. */
export const MOUSE_HELP: [string, string][] = [
  ['Drag a clip', 'Move it (with everything selected), onto another track too. Hold Alt for no snapping, Shift to overwrite what it lands on'],
  ['Ctrl+click a clip', 'Add it to the selection, or take it out'],
  ['Drag over empty space', 'Select every clip the rectangle touches (Ctrl adds to the selection)'],
  ['Drag a clip edge', 'Trim (ripple trim when Ripple is on)'],
  ['Alt+drag a clip edge', 'Roll edit with the touching clip'],
  ['Alt+drag a clip', 'Slip: change which part of the source plays'],
  ['Ctrl+wheel', 'Zoom the timeline around the pointer'],
  ['Esc', 'Cancel a drag, close a menu or clear the selection']
]

/** Keys with a fixed meaning that can't be reassigned. */
const RESERVED = ['Escape', 'Enter', 'Tab']

/** The combination a key press stands for; null for a modifier on its own. */
export function comboOf(e: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>): string | null {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead', 'Process'].includes(e.key)) return null
  let key = e.key === ' ' ? 'Space' : e.key
  let shift = e.shiftKey
  const letter = /^Key([A-Z])$/.exec(e.code)?.[1]
  // Letters by what is printed on the key; by position on layouts without Latin letters, and with Alt on macOS.
  if (/^[a-z]$/i.test(key)) key = key.toUpperCase()
  else if (letter) key = letter
  // For signs the character already says whether Shift was held.
  else if (key.length === 1) shift = false
  return [(e.ctrlKey || e.metaKey) && 'Mod', e.altKey && 'Alt', shift && 'Shift', key].filter(Boolean).join('+')
}

export const keysOf = (id: string): string[] => prefs().shortcuts[id] ?? SHORTCUTS.find((s) => s.id === id)?.keys ?? []

/** The action a combination belongs to. */
export const actionFor = (combo: string): string | undefined => SHORTCUTS.find((s) => keysOf(s.id).includes(combo))?.id

/** "Mod++" ends in the plus key itself. */
const split = (combo: string): string[] => (combo === '+' ? ['+'] : combo.endsWith('++') ? [...combo.slice(0, -2).split('+'), '+'] : combo.split('+'))

const SIGNS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', '-': '−', Delete: 'Del' }
const MAC: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧' }
/** How a combination is shown. */
export function comboLabel(combo: string): string {
  const parts = split(combo)
  const key = parts.pop()!
  const sign = SIGNS[key] ?? key
  return isMac() ? parts.map((p) => MAC[p]).join('') + sign : [...parts.map((p) => (p === 'Mod' ? 'Ctrl' : p)), sign].join('+')
}
/** The first combination of an action, for menus and tooltips. */
export const shortcutLabel = (id: string): string | undefined => {
  const k = keysOf(id)[0]
  return k ? comboLabel(k) : undefined
}

/** The same, kept current while shown. */
export function useShortcutLabel(id: string | undefined): string | undefined {
  usePrefs((s) => s.shortcuts)
  return id ? shortcutLabel(id) : undefined
}

/** Gives a combination to an action, taking it from whichever had it. */
export function assignShortcut(id: string, combo: string): { takenFrom?: ShortcutDef; error?: string } {
  if (RESERVED.includes(split(combo).pop()!)) return { error: 'This key has a fixed meaning and can’t be changed.' }
  const other = SHORTCUTS.find((s) => s.id !== id && keysOf(s.id).includes(combo))
  const next = { ...prefs().shortcuts, [id]: [combo] }
  if (other) next[other.id] = keysOf(other.id).filter((k) => k !== combo)
  setPrefs({ shortcuts: next })
  return { takenFrom: other }
}
export const clearShortcut = (id: string): void => setPrefs({ shortcuts: { ...prefs().shortcuts, [id]: [] } })
export const resetShortcuts = (): void => setPrefs({ shortcuts: {} })
