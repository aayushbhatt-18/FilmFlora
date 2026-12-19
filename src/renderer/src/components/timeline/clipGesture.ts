/**
 * Pointer gestures on timeline clips: move, trim, roll, slip and transition
 * length. Each gesture recomputes the edit from the clips as they were when
 * the drag started (so results never accumulate rounding), pushes live
 * results with `updateGesture`, and becomes ONE undo step on release.
 *
 * Listeners live on `window`, not the clip element, because a clip moved to
 * another track is re-mounted in that track's lane mid-drag.
 */
import type { Clip, Track } from '@shared/project'
import { clipEnd } from '@engine/timeline'
import { snapToFrame, formatDuration } from '@engine/timecode'
import { leftNeighbor, moveClips, rightNeighbor, rollEdit, slipClip, snapDelta, snapTargets, trimClip, withPartners, type EditContext } from '@engine/edit'
import { durationForEdge, previousClip, transitionSpan } from '@engine/effects/applied'
import { useEditor } from '@renderer/store/editorStore'
import { EDGE_SCROLL_X, scrollSeconds } from './autoScroll'
import { HEADER_W } from './constants'

export type GestureKind = 'move' | 'trim-left' | 'trim-right' | 'roll-left' | 'roll-right' | 'slip' | 'transition' | 'transition-left'

/** Pixels the pointer must travel before a press becomes a drag (so clicks still select). */
const DRAG_THRESHOLD = 3
/** Snap distance in screen pixels. */
const SNAP_PX = 8
/** Distance from the scroll container edge that starts auto-scrolling. */
const EDGE_PX = 40

const CURSORS: Record<GestureKind, string> = {
  move: 'grabbing',
  'trim-left': 'ew-resize',
  'trim-right': 'ew-resize',
  'roll-left': 'col-resize',
  'roll-right': 'col-resize',
  slip: 'col-resize',
  transition: 'ew-resize',
  'transition-left': 'ew-resize'
}

/** Floating readout next to the pointer (plain DOM: no React re-render per move). */
function createReadout(): { show: (x: number, y: number, text: string) => void; remove: () => void } {
  const el = document.createElement('div')
  el.className = 'pointer-events-none fixed z-[80] rounded bg-black/85 px-1.5 py-0.5 font-mono text-[11px] text-white shadow'
  el.style.display = 'none'
  document.body.appendChild(el)
  return {
    show: (x, y, text) => {
      el.textContent = text
      el.style.display = 'block'
      el.style.left = `${x + 14}px`
      el.style.top = `${y - 26}px`
    },
    remove: () => el.remove()
  }
}

const signed = (t: number) => `${t < 0 ? '−' : '+'}${formatDuration(Math.abs(t))}`

function laneTrackAt(clientX: number, clientY: number): string | null {
  const el = document.elementFromPoint(clientX, clientY)
  return (el?.closest('[data-lane]') as HTMLElement | null)?.dataset.lane ?? null
}

/**
 * Starts tracking a press on a clip. Returns immediately; the drag begins only
 * once the pointer moves past the threshold. `onClick` runs instead if it never does.
 */
export function pressClip(e: React.PointerEvent, clip: Clip, kind: GestureKind, onClick: () => void): void {
  const store = useEditor.getState()
  const startX = e.clientX
  const startY = e.clientY
  const pointerId = e.pointerId
  const scroller = (e.currentTarget as HTMLElement).closest<HTMLElement>('[data-timeline-scroll]')
  const startScroll = scroller?.scrollLeft ?? 0
  let ctx: EditContext | null = null
  let ids: ReadonlySet<string> = new Set()
  let targets: number[] = []
  let edges: number[] = []
  let readout: ReturnType<typeof createReadout> | null = null
  let lastClient = { x: startX, y: startY }
  let trackOffset = 0
  let autoScroll = 0
  let lastTick = 0
  // Shift held from the start only meant adding to the selection.
  let shiftIsFresh = !e.shiftKey

  // Roll needs a touching neighbour; without one it is an ordinary trim.
  let gesture: GestureKind = kind
  let partner: Clip | undefined
  if (kind === 'roll-left' || kind === 'roll-right') {
    partner = kind === 'roll-left' ? leftNeighbor(store.sequence.clips, clip) : rightNeighbor(store.sequence.clips, clip)
    if (!partner) gesture = kind === 'roll-left' ? 'trim-left' : 'trim-right'
  }

  const begin = () => {
    const s = useEditor.getState()
    s.beginGesture()
    ctx = s.editContext()
    if (gesture === 'move') {
      // Drag the whole selection when the pressed clip is part of it.
      const locked = new Set(s.sequence.tracks.filter((t) => t.locked).map((t) => t.id))
      const base = s.selectedClipIds.includes(clip.id) ? s.selectedClipIds : [clip.id]
      const expanded = s.linkedSelection ? withPartners(ctx.clips, base) : new Set(base)
      ids = new Set([...expanded].filter((id) => !locked.has(ctx!.clips.find((c) => c.id === id)?.trackId ?? '')))
      const moving = ctx.clips.filter((c) => ids.has(c.id))
      edges = moving.flatMap((c) => [c.start, clipEnd(c)])
    } else if (gesture === 'trim-left' || gesture === 'roll-left') {
      ids = new Set([clip.id, ...(partner ? [partner.id] : [])])
      edges = [clip.start]
    } else if (gesture === 'trim-right' || gesture === 'roll-right') {
      ids = new Set([clip.id, ...(partner ? [partner.id] : [])])
      edges = [clipEnd(clip)]
    } else if (gesture === 'transition' || gesture === 'transition-left') {
      ids = new Set([clip.id])
      partner = previousClip(s.sequence, clip)
      const span = transitionSpan(clip, partner)
      edges = [gesture === 'transition' ? span.end : span.start]
    }
    if (s.snapping && gesture !== 'slip') {
      const extra = [s.playhead, ...s.sequence.markers.map((m) => m.time), ...(s.inPoint !== null ? [s.inPoint] : []), ...(s.outPoint !== null ? [s.outPoint] : [])]
      // While trimming with linked selection, the partner's own edges are not targets.
      const exclude = gesture === 'move' ? ids : s.linkedSelection ? withPartners(ctx.clips, [clip.id]) : new Set([clip.id])
      targets = snapTargets(ctx.clips, exclude, extra)
    }
    readout = createReadout()
    document.body.style.cursor = CURSORS[gesture]
  }

  const compute = (clientX: number, clientY: number, altKey: boolean, overwrite: boolean) => {
    if (!ctx) return
    const s = useEditor.getState()
    const pxPerSec = s.pxPerSec
    const scrolled = (scroller?.scrollLeft ?? 0) - startScroll
    let delta = (clientX - startX + scrolled) / pxPerSec
    let snapAt: number | null = null
    if (targets.length > 0 && !altKey) {
      const snapped = snapDelta(targets, edges, delta, SNAP_PX / pxPerSec)
      delta = snapped.delta
      snapAt = snapped.at
    }
    // Unsnapped edits land on frame boundaries.
    if (snapAt === null && edges.length > 0) delta = snapToFrame(edges[0] + delta, s.sequence.fps) - edges[0]

    let clips = ctx.clips
    let label = ''
    switch (gesture) {
      case 'move': {
        const anchorTrack = s.sequence.tracks.find((t) => t.id === clip.trackId)
        const over = laneTrackAt(clientX, clientY)
        const overTrack = s.sequence.tracks.find((t) => t.id === over)
        if (anchorTrack && overTrack && overTrack.kind === anchorTrack.kind) {
          const list = ctx.tracks.filter((t: Track) => t.kind === anchorTrack.kind)
          trackOffset = list.findIndex((t) => t.id === overTrack.id) - list.findIndex((t) => t.id === anchorTrack.id)
        }
        const r = moveClips(ctx, ids, delta, trackOffset, anchorTrack?.kind ?? 'video', s.ripple ? 'insert' : overwrite ? 'overwrite' : 'free')
        clips = r.clips
        const moved = r.clips.find((c) => c.id === clip.id)
        const count = ctx.clips.filter((c) => ids.has(c.id) && !(c.kind === 'audio' && c.linkedId && ids.has(c.linkedId))).length
        label = `${count > 1 ? `${count} clips  ` : ''}${formatDuration(moved?.start ?? 0)}  (${signed(r.applied)})${s.ripple ? '  insert' : overwrite ? '  overwrite' : ''}`
        // Moved aside to a free place: it is no longer on the snap line.
        if (snapAt !== null && Math.abs(r.applied - delta) > 1e-6) snapAt = null
        break
      }
      case 'trim-left':
      case 'trim-right': {
        const r = trimClip(ctx, clip.id, gesture === 'trim-left' ? 'left' : 'right', delta, { ripple: s.ripple, linked: s.linkedSelection })
        clips = r.clips
        const c = r.clips.find((x) => x.id === clip.id)!
        label = `${formatDuration(c.duration)}  (${signed(gesture === 'trim-left' ? -r.applied : r.applied)})${s.ripple ? '  ripple' : ''}`
        break
      }
      case 'roll-left':
      case 'roll-right': {
        const [l, r] = gesture === 'roll-left' ? [partner!, clip] : [clip, partner!]
        const res = rollEdit(ctx, l.id, r.id, delta, { linked: s.linkedSelection })
        clips = res.clips
        label = `Roll ${signed(res.applied)}`
        break
      }
      case 'slip': {
        // Dragging right reveals earlier material, like pulling film through a gate.
        const res = slipClip(ctx, clip.id, -delta * clip.speed, { linked: s.linkedSelection })
        clips = res.clips
        const c = res.clips.find((x) => x.id === clip.id)!
        label = `Source ${formatDuration(c.sourceIn)} – ${formatDuration(c.sourceIn + c.duration * c.speed)}`
        snapAt = null
        break
      }
      case 'transition':
      case 'transition-left': {
        const base = clip.transitionIn
        if (!base) break
        const dur = Math.min(clip.duration / 2, Math.max(2 / s.sequence.fps, durationForEdge(clip, partner, gesture === 'transition' ? 'right' : 'left', edges[0] + delta)))
        clips = ctx.clips.map((c) => (c.id === clip.id ? { ...c, transitionIn: { ...base, duration: dur } } : c))
        label = `${base.name} ${dur.toFixed(2)} s`
        break
      }
    }
    s.updateGesture(clips, snapAt)
    readout?.show(clientX, clientY, label)
  }

  const tick = (now: number) => {
    if (!autoScroll || !scroller) return
    scroller.scrollLeft += autoScroll * scrollSeconds(now, lastTick)
    lastTick = now
    compute(lastClient.x, lastClient.y, false, false)
    requestAnimationFrame(tick)
  }

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    if (!ctx) {
      if (Math.abs(ev.clientX - startX) < DRAG_THRESHOLD && Math.abs(ev.clientY - startY) < DRAG_THRESHOLD) return
      begin()
    }
    // A released button that we missed (e.g. Alt-Tab) ends the drag.
    if (ev.buttons === 0) {
      finish(true)
      return
    }
    lastClient = { x: ev.clientX, y: ev.clientY }
    if (scroller) {
      const r = scroller.getBoundingClientRect()
      const left = r.left + HEADER_W
      const was = autoScroll
      autoScroll = ev.clientX < left + EDGE_PX ? -EDGE_SCROLL_X : ev.clientX > r.right - EDGE_PX ? EDGE_SCROLL_X : 0
      if (autoScroll && !was) {
        lastTick = 0
        requestAnimationFrame(tick)
      }
    }
    if (!ev.shiftKey) shiftIsFresh = true
    compute(ev.clientX, ev.clientY, ev.altKey && gesture === 'move', ev.shiftKey && shiftIsFresh)
  }

  const finish = (commit: boolean) => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onCancel)
    window.removeEventListener('blur', onCancel)
    autoScroll = 0
    readout?.remove()
    document.body.style.cursor = ''
    const s = useEditor.getState()
    if (!ctx) return
    if (commit && s.gestureStart) s.endGesture()
    else s.cancelGesture()
  }
  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    const dragged = !!ctx
    finish(true)
    if (!dragged) onClick()
  }
  const onCancel = () => finish(false)

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onCancel)
  window.addEventListener('blur', onCancel)
}
