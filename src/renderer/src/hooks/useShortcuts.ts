import { useEffect } from 'react'
import { sequenceDuration } from '@engine/timeline'
import { closeProject, openProject, saveProject } from '@renderer/features/project'
import { actionFor, comboOf } from '@renderer/lib/shortcuts'
import { selectPrimaryClip, useEditor } from '@renderer/store/editorStore'

const isTypingTarget = (el: EventTarget | null): boolean => {
  if (!(el instanceof HTMLElement)) return false
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
}

type State = ReturnType<typeof useEditor.getState>

/** What each shortcut does (ids from lib/shortcuts.ts). */
export const ACTIONS: Record<string, (s: State) => void> = {
  play: (s) => s.togglePlay(),
  shuttleBack: (s) => s.shuttle(-1),
  pause: (s) => s.pause(),
  shuttleForward: (s) => s.shuttle(1),
  prevFrame: (s) => s.stepFrames(-1),
  nextFrame: (s) => s.stepFrames(1),
  back10: (s) => s.stepFrames(-10),
  forward10: (s) => s.stepFrames(10),
  start: (s) => s.seek(0),
  end: (s) => s.seek(sequenceDuration(s.sequence)),
  markIn: (s) => s.markIn(),
  markOut: (s) => s.markOut(),
  clearInOut: (s) => s.clearInOut(),
  split: (s) => s.splitAtPlayhead(),
  delete: (s) => s.deleteSelected(),
  rippleDelete: (s) => s.deleteSelected(true),
  undo: (s) => s.undo(),
  redo: (s) => s.redo(),
  copy: (s) => s.copySelection(),
  cut: (s) => s.cutSelection(),
  paste: (s) => s.paste(),
  selectAll: (s) => s.selectAll(),
  zoomIn: (s) => s.zoomBy(1.25),
  zoomOut: (s) => s.zoomBy(0.8),
  fit: (s) => s.fitTimeline(),
  marker: (s) => s.addMarker(),
  snapping: (s) => s.toggleSnapping(),
  new: () => void closeProject(),
  open: () => void openProject(),
  save: () => void saveProject(),
  saveAs: () => void saveProject(true),
  import: (s) => void s.importMedia('files'),
  export: (s) => s.openDialog('export'),
  preferences: (s) => s.openDialog('preferences'),
  shortcuts: (s) => s.openDialog('shortcuts')
}
/** Also available on the welcome screen. */
const ANYWHERE = ['open', 'preferences', 'shortcuts']
/** Work while typing in a field, as in any program. */
const WHILE_TYPING = ['save', 'saveAs', 'open']

/** Global editor keyboard shortcuts. */
export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = useEditor.getState()
      if (e.defaultPrevented) return
      const combo = comboOf(e)
      const id = combo ? actionFor(combo) : undefined
      if (isTypingTarget(e.target) && !(id && WHILE_TYPING.includes(id) && (e.ctrlKey || e.metaKey))) return
      // During a timeline drag only Escape (cancel the drag) is handled.
      if (s.gestureStart) {
        if (e.key === 'Escape') {
          e.preventDefault()
          s.cancelGesture()
        }
        return
      }
      // An open menu, list, question or dialog owns the keyboard (Escape closes it, not the selection).
      if (s.dialog || document.querySelector('[role="menu"], [role="listbox"], [role="alertdialog"]')) return
      if (s.screen !== 'editor' && !(id && ANYWHERE.includes(id))) return
      // A button reached with the keyboard is pressed with Space and Enter.
      const button = e.target instanceof HTMLButtonElement ? e.target : null
      if ((e.key === ' ' || e.key === 'Enter') && button?.matches(':focus-visible')) return

      if (e.key === 'Escape') {
        if (s.cropClipId) s.endCrop()
        else s.clearSelection()
      } else if (e.key === 'Enter') {
        // Enter ends cropping, or edits the text of the selected title in the player.
        const clip = selectPrimaryClip(s)
        if (s.cropClipId) s.endCrop()
        else if (clip?.kind === 'title' && !button && s.playhead >= clip.start && s.playhead < clip.start + clip.duration) s.editText(clip.id)
        else return
      } else if (id) ACTIONS[id](s)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
