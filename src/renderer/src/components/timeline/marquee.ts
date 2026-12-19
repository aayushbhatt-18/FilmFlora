import { clipEnd } from '@engine/timeline'
import { useEditor } from '@renderer/store/editorStore'
import { EDGE_SCROLL_X, EDGE_SCROLL_Y, scrollSeconds } from './autoScroll'
import { HEADER_W } from './constants'

export interface MarqueeBox {
  left: number
  top: number
  width: number
  height: number
}

/** Pixels before a press on empty space becomes a selection rectangle. */
const THRESHOLD = 3
const EDGE_PX = 30

/**
 * Drags out a selection rectangle from a press on an empty part of the
 * timeline. Clips are tested by their times, not by what is drawn, so clips
 * scrolled out of sight count too. The selection follows the rectangle live.
 */
export function startMarquee(e: React.PointerEvent, content: HTMLElement, draw: (box: MarqueeBox | null) => void): void {
  const scroller = content.closest<HTMLElement>('[data-timeline-scroll]')
  const pointerId = e.pointerId
  const additive = e.shiftKey || e.ctrlKey || e.metaKey
  const before = useEditor.getState()
  const kept = additive ? before.selectedClipIds : []
  const point = (x: number, y: number) => {
    const r = content.getBoundingClientRect()
    return { x: Math.max(HEADER_W, x - r.left), y: y - r.top }
  }
  const from = point(e.clientX, e.clientY)
  let last = { x: e.clientX, y: e.clientY }
  let active = false
  let raf = 0
  let lastTick = 0

  const update = () => {
    const to = point(last.x, last.y)
    const box: MarqueeBox = { left: Math.min(from.x, to.x), top: Math.min(from.y, to.y), width: Math.abs(to.x - from.x), height: Math.abs(to.y - from.y) }
    if (!active && box.width <= THRESHOLD && box.height <= THRESHOLD) return
    active = true
    draw(box)
    const s = useEditor.getState()
    const top = content.getBoundingClientRect().top
    const inside = new Set<string>()
    content.querySelectorAll<HTMLElement>('[data-lane]').forEach((lane) => {
      const r = lane.getBoundingClientRect()
      if (r.bottom - top > box.top && r.top - top < box.top + box.height) inside.add(lane.dataset.lane!)
    })
    const t0 = (box.left - HEADER_W) / s.pxPerSec
    const t1 = (box.left + box.width - HEADER_W) / s.pxPerSec
    const open = new Set(s.sequence.tracks.filter((t) => !t.locked && inside.has(t.id)).map((t) => t.id))
    const hits = s.sequence.clips.filter((c) => open.has(c.trackId) && c.start < t1 && clipEnd(c) > t0).map((c) => c.id)
    s.selectClips([...kept, ...hits])
  }

  const tick = (now: number) => {
    raf = 0
    if (!scroller) return
    const r = scroller.getBoundingClientRect()
    const dx = last.x < r.left + HEADER_W + EDGE_PX ? -EDGE_SCROLL_X : last.x > r.right - EDGE_PX ? EDGE_SCROLL_X : 0
    const dy = last.y < r.top + EDGE_PX ? -EDGE_SCROLL_Y : last.y > r.bottom - EDGE_PX ? EDGE_SCROLL_Y : 0
    const was = [scroller.scrollLeft, scroller.scrollTop]
    const seconds = scrollSeconds(now, lastTick)
    lastTick = now
    scroller.scrollLeft += dx * seconds
    scroller.scrollTop += dy * seconds
    if (scroller.scrollLeft === was[0] && scroller.scrollTop === was[1]) {
      lastTick = 0
      return
    }
    update()
    raf = requestAnimationFrame(tick)
  }

  const end = () => {
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', onKey, true)
    cancelAnimationFrame(raf)
    draw(null)
  }
  const cancel = () => {
    end()
    if (active) useEditor.setState({ selectedClipIds: before.selectedClipIds, selectedItem: before.selectedItem })
  }
  const onMove = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    if (ev.buttons === 0) return end()
    last = { x: ev.clientX, y: ev.clientY }
    update()
    if (active && !raf) raf = requestAnimationFrame(tick)
  }
  const onUp = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId) return
    end()
    // A plain click on empty space clears the selection.
    if (!active && !additive) useEditor.getState().clearSelection()
  }
  const onKey = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return
    ev.preventDefault()
    ev.stopPropagation()
    cancel()
  }
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('blur', cancel)
  window.addEventListener('keydown', onKey, true)
}
