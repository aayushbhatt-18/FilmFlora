import { create } from 'zustand'
import type { Clip, MediaAsset, Track } from '@shared/project'
import { snapDelta, snapTargets, transitionTarget } from '@engine/edit'
import { clipAtTime, clipEnd, findFreeStart } from '@engine/timeline'
import { snapToFrame } from '@engine/timecode'
import { LIBRARY_ITEMS, type LibraryItem } from '@renderer/lib/library'
import type { DragPayload } from '@renderer/lib/dnd'
import { prefs } from '@renderer/lib/prefs'
import { useEditor } from '@renderer/store/editorStore'

/**
 * Works out where something dragged from the library lands on the timeline:
 * effects and filters on a clip, transitions on a cut, everything else on a
 * track. The same answer draws the highlight and makes the edit, so what is
 * shown is what happens.
 */

export type DropTarget =
  /** `replaces` is the applied preset under the pointer, which the new one takes the place of. */
  | { kind: 'effect'; clipId: string; label: string; replaces?: string }
  /** `clipId` is the clip after the cut. */
  | { kind: 'transition'; clipId: string; label: string }

const SNAP_PX = 8
/** A transition may be dropped this far from a cut, in empty space too. */
const CUT_PX = 24

/** The highlighted target of the drag in progress. */
export const useDropTarget = create<{ target: DropTarget | null }>(() => ({ target: null }))
export const showDropTarget = (target: DropTarget | null): void => {
  const now = useDropTarget.getState().target
  if (now === target || (now && target && now.clipId === target.clipId && now.kind === target.kind && now.label === target.label)) return
  useDropTarget.setState({ target })
}

const itemOf = (payload: DragPayload): LibraryItem | undefined => (payload.source === 'library' ? LIBRARY_ITEMS.find((i) => i.id === payload.itemId) : undefined)

/** The clip (or cut) an effect, filter or transition would be applied to at `time` on `track`. */
export function modifierTarget(payload: DragPayload, track: Track, time: number, under: EventTarget | null): DropTarget | null {
  const item = itemOf(payload)
  const { sequence, pxPerSec } = useEditor.getState()
  if (!item) return null
  let clip = clipAtTime(sequence.clips, track.id, time)
  if (!clip && item.kind === 'transition') {
    // Just beside a clip still means its edge.
    const near = (c: Clip) => Math.min(Math.abs(c.start - time), Math.abs(clipEnd(c) - time))
    const beside = sequence.clips.filter((c) => c.trackId === track.id && near(c) * pxPerSec < CUT_PX).sort((a, b) => near(a) - near(b))
    clip = beside[0]
  }
  // The sound of a video stands for the video.
  if (clip?.kind === 'audio' && clip.linkedId) clip = sequence.clips.find((c) => c.id === clip!.linkedId)
  if (!clip || clip.kind === 'audio' || sequence.tracks.find((t) => t.id === clip!.trackId)?.locked) return null
  if (item.kind === 'transition') {
    const to = transitionTarget(sequence.clips, clip, time)
    return { kind: 'transition', clipId: to.id, label: to.transitionIn ? `Replace with ${item.name}` : item.name }
  }
  const chip = under instanceof Element ? under.closest<HTMLElement>('[data-effect-chip]')?.dataset.effectChip : undefined
  const old = chip ? clip.effects.find((e) => e.presetId === chip) : undefined
  return old && old.presetId !== item.presetId
    ? { kind: 'effect', clipId: clip.id, label: `Replace ${old.name} with ${item.name}`, replaces: old.presetId }
    : { kind: 'effect', clipId: clip.id, label: `Apply ${item.name}` }
}

/** Applies a dropped effect, filter or transition and selects what it made. */
export function dropModifier(payload: DragPayload, target: DropTarget): void {
  const item = itemOf(payload)
  const s = useEditor.getState()
  if (!item) return
  if (target.kind === 'transition') {
    s.setTransition(target.clipId, item)
    s.selectItem({ kind: 'transition', clipId: target.clipId })
    return
  }
  if (target.replaces) s.replaceEffect(target.clipId, target.replaces, item)
  else s.applyEffectToClip(target.clipId, item)
  s.selectItem({ kind: 'effect', clipId: target.clipId, presetId: item.presetId ?? item.id })
}

const mediaSeconds = (m: MediaAsset): number => (m.type === 'image' && !m.animated ? prefs().stillSeconds : m.duration)

export interface Landing {
  start: number
  /** Undefined when the length isn't known yet (files dragged from outside). */
  duration?: number
  /** The edge it snapped to. */
  snapped: number | null
}

/** Where media dropped at `time` starts: snapped to edges, markers and the playhead, and never over another clip. */
export function landing(payload: DragPayload | null, track: Track, time: number): Landing {
  const s = useEditor.getState()
  const asset = payload?.source === 'media' ? s.media.find((m) => m.id === payload.assetId) : undefined
  const item = payload ? itemOf(payload) : undefined
  const duration = asset ? mediaSeconds(asset) : item ? (item.kind === 'image' ? prefs().stillSeconds : item.kind === 'title' ? (item.duration ?? 5) : item.kind === 'sticker' ? (item.duration ?? 4) : item.duration) : undefined
  let start = snapToFrame(time, s.sequence.fps)
  let snapped: number | null = null
  if (s.snapping) {
    const extra = [s.playhead, ...s.sequence.markers.map((m) => m.time)]
    const hit = snapDelta(snapTargets(s.sequence.clips, new Set(), extra), duration ? [time, time + duration] : [time], 0, SNAP_PX / s.pxPerSec)
    if (hit.at !== null) {
      start = Math.max(0, time + hit.delta)
      snapped = hit.at
    }
  }
  if (duration) {
    const free = findFreeStart(s.sequence.clips, track.id, start, duration)
    if (Math.abs(free - start) > 1e-6) return { start: free, duration, snapped: null }
  }
  return { start, duration, snapped }
}
