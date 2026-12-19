import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ContextMenu, DropdownMenu } from 'radix-ui'
import { AudioLines, Plus, Video } from 'lucide-react'
import type { Track } from '@shared/project'
import { clipEnd, sequenceDuration } from '@engine/timeline'
import { useEditor } from '@renderer/store/editorStore'
import { LIBRARY_ITEMS } from '@renderer/lib/library'
import { activeDrag, isClipModifier, readDrop } from '@renderer/lib/dnd'
import { menuContentClass, menuItemClass, menuSeparatorClass, Shortcut, Tip } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'
import { HEADER_W, RULER_H, TAIL_SECONDS, trackHeight } from './constants'
import { Ruler } from './Ruler'
import { TrackHeader } from './TrackHeader'
import { ClipView } from './ClipView'
import { dropModifier, landing, modifierTarget, showDropTarget, type Landing } from './dropTarget'
import { startMarquee, type MarqueeBox } from './marquee'
import { TransitionDropMark, TransitionView } from './TransitionView'
import { droppedFilePaths, hasOsFiles } from '@renderer/components/library/MediaPanel'

/** The red playhead line (its draggable head lives in the ruler); only this subscribes to the playhead. */
function Playhead() {
  const playhead = useEditor((s) => s.playhead)
  const pxPerSec = useEditor((s) => s.pxPerSec)
  return <div className="pointer-events-none absolute bottom-0 top-0 z-[15] w-px bg-playhead" style={{ left: HEADER_W + playhead * pxPerSec }} />
}

/** The snap line shown while a drag is snapped to an edge, marker or the playhead. */
function SnapLine() {
  const at = useEditor((s) => s.snapIndicator)
  const pxPerSec = useEditor((s) => s.pxPerSec)
  if (at === null) return null
  return <div className="pointer-events-none absolute bottom-0 top-0 z-[16] w-px bg-[#ffd166] shadow-[0_0_4px_#ffd166]" style={{ left: HEADER_W + at * pxPerSec }} />
}

interface View {
  /** Visible lane range in content pixels (excluding track headers). */
  left: number
  width: number
}

function TrackLane({ track, width, height, view }: { track: Track; width: number; height: number; view: View }) {
  const clips = useEditor((s) => s.sequence.clips)
  const selectedIds = useEditor((s) => s.selectedClipIds)
  const pxPerSec = useEditor((s) => s.pxPerSec)
  const hasClipboard = useEditor((s) => s.clipboard.length > 0)
  const [drop, setDrop] = useState<Landing | null>(null)
  const [menuTime, setMenuTime] = useState(0)
  // Only clips within the visible range (plus one screen either side) are rendered.
  const laneClips = useMemo(() => {
    const from = (view.left - view.width) / pxPerSec
    const to = (view.left + 2 * view.width) / pxPerSec
    return clips.filter((c) => c.trackId === track.id && clipEnd(c) >= from && c.start <= to)
  }, [clips, track.id, view.left, view.width, pxPerSec])
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])

  const accepts = () => {
    const d = activeDrag()
    return !!d && !isClipModifier(d.kind) && !track.locked
  }
  const timeAt = (e: React.DragEvent) => Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerSec)

  const lane = (
    <div
      data-lane={track.id}
      onContextMenu={(e) => setMenuTime(Math.max(0, (e.clientX - e.currentTarget.getBoundingClientRect().left) / pxPerSec))}
      className={cn(
        'relative border-b border-line-soft',
        track.kind === 'video' ? 'bg-panel-2' : 'bg-app/40',
        track.locked && 'bg-[repeating-linear-gradient(135deg,#232428_0_8px,#26272b_8px_16px)]'
      )}
      style={{ width, height }}
      onDragOver={(e) => {
        // Files dragged straight from Explorer/Finder.
        if (hasOsFiles(e) && !track.locked) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          setDrop(landing(null, track, timeAt(e)))
          return
        }
        const payload = activeDrag()
        if (payload && isClipModifier(payload.kind)) {
          const target = modifierTarget(payload, track, timeAt(e), e.target)
          showDropTarget(target)
          if (!target) return
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
          return
        }
        if (!accepts()) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDrop(landing(payload, track, timeAt(e)))
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        setDrop(null)
        showDropTarget(null)
      }}
      onDrop={(e) => {
        setDrop(null)
        showDropTarget(null)
        if (hasOsFiles(e)) {
          e.preventDefault()
          if (track.locked) return
          const paths = droppedFilePaths(e)
          if (paths.length > 0) void useEditor.getState().importMedia(paths, { place: { trackId: track.id, time: landing(null, track, timeAt(e)).start } })
          return
        }
        const payload = readDrop(e)
        if (!payload) return
        e.preventDefault()
        if (isClipModifier(payload.kind)) {
          const target = modifierTarget(payload, track, timeAt(e), e.target)
          if (target) dropModifier(payload, target)
          return
        }
        const s = useEditor.getState()
        // Picture places of a template are found by the pointer, everything else lands where it is shown.
        const t = timeAt(e)
        const place = s.sequence.clips.some((c) => c.trackId === track.id && c.placeholder !== undefined && t >= c.start && t < clipEnd(c))
        const opts = { trackId: track.id, time: place ? t : landing(payload, track, t).start }
        if (payload.source === 'media') {
          const asset = s.media.find((m) => m.id === payload.assetId)
          if (asset) s.placeMediaAsset(asset, opts)
        } else {
          const item = LIBRARY_ITEMS.find((i) => i.id === payload.itemId)
          if (item) s.placeLibraryItem(item, opts)
        }
      }}
    >
      {laneClips.map((c) => (
        <ClipView key={c.id} clip={c} track={track} pxPerSec={pxPerSec} height={height} selected={selected.has(c.id)} />
      ))}
      {laneClips.map((c) => c.transitionIn && <TransitionView key={c.id} clip={c} track={track} pxPerSec={pxPerSec} />)}
      <TransitionDropMark clips={laneClips} pxPerSec={pxPerSec} />
      {drop && (
        <div
          data-drop-ghost={drop.start.toFixed(4)}
          className={cn('pointer-events-none absolute bottom-[2px] top-[2px] z-[5] rounded-[5px] border-2 border-[#ffd166]', drop.duration && 'bg-[#ffd166]/20')}
          style={{ left: drop.start * pxPerSec, width: drop.duration ? drop.duration * pxPerSec : 0 }}
        />
      )}
      {drop && drop.snapped !== null && <div className="pointer-events-none absolute bottom-0 top-0 z-[6] w-px bg-[#ffd166] shadow-[0_0_4px_#ffd166]" style={{ left: drop.snapped * pxPerSec }} />}
      {drop && <div className="pointer-events-none absolute inset-0 bg-[#ffd166]/5 ring-1 ring-inset ring-[#ffd166]/50" />}
    </div>
  )

  if (track.locked) return lane
  const a = useEditor.getState()
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>{lane}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuContentClass}>
          <ContextMenu.Item
            className={menuItemClass}
            disabled={!hasClipboard}
            onSelect={() => {
              a.seek(menuTime)
              a.paste()
            }}
          >
            Paste Here<Shortcut action="paste" />
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.deleteGap(track.id, menuTime)}>
            Delete Gap
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={a.closeGaps}>
            Close All Gaps
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

const AddTrackMenu = memo(function AddTrackMenu() {
  const addTrack = useEditor((s) => s.addTrack)
  return (
    <DropdownMenu.Root modal={false}>
      <Tip label="Add track">
        <DropdownMenu.Trigger className="flex h-6 w-6 items-center justify-center rounded text-fg-muted outline-none hover:bg-hover hover:text-fg">
          <Plus size={14} />
        </DropdownMenu.Trigger>
      </Tip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className={menuContentClass}>
          <DropdownMenu.Item className={menuItemClass} onSelect={() => addTrack('video')}>
            <Video size={14} /> Add Video Track
          </DropdownMenu.Item>
          <DropdownMenu.Item className={menuItemClass} onSelect={() => addTrack('audio')}>
            <AudioLines size={14} /> Add Audio Track
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
})

export function Timeline() {
  const scrollRef = useRef<HTMLDivElement>(null)
  const tracks = useEditor((s) => s.sequence.tracks)
  const clips = useEditor((s) => s.sequence.clips)
  const pxPerSec = useEditor((s) => s.pxPerSec)
  const viewportPx = useEditor((s) => s.timelineViewportPx)
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null)
  const [view, setView] = useState<View>({ left: 0, width: 1200 })

  // Track the visible range (rAF-throttled) so the ruler and lanes render only what is on screen.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let raf = 0
    const update = () => {
      raf = 0
      setView((v) => {
        const next = { left: el.scrollLeft, width: Math.max(1, el.clientWidth - HEADER_W) }
        return v.left === next.left && v.width === next.width ? v : next
      })
    }
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    update()
    el.addEventListener('scroll', onScroll, { passive: true })
    const ro = new ResizeObserver(onScroll)
    ro.observe(el)
    return () => {
      el.removeEventListener('scroll', onScroll)
      ro.disconnect()
      cancelAnimationFrame(raf)
    }
  }, [])

  const duration = useMemo(() => sequenceDuration({ clips }), [clips])
  const contentW = Math.max((duration + TAIL_SECONDS) * pxPerSec, viewportPx)
  // Between the pictures and the sound.
  const divider = 'border-t-[3px] border-[#16171a]'
  const firstAudioIndex = tracks.findIndex((t) => t.kind === 'audio')

  // Report the lane viewport width (for Fit Timeline and content sizing).
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => useEditor.getState().setTimelineViewport(el.clientWidth - HEADER_W))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Ctrl/⌘ + wheel zooms around the cursor; needs a non-passive listener to preventDefault.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return
      e.preventDefault()
      const s = useEditor.getState()
      const rect = el.getBoundingClientRect()
      const cursorX = e.clientX - rect.left - HEADER_W
      const t = (el.scrollLeft + cursorX) / s.pxPerSec
      s.zoomBy(e.deltaY < 0 ? 1.15 : 1 / 1.15)
      requestAnimationFrame(() => {
        el.scrollLeft = Math.max(0, t * useEditor.getState().pxPerSec - cursorX)
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [])

  // Page-follow: keep the playhead visible during playback without re-rendering.
  useEffect(
    () =>
      useEditor.subscribe((s, prev) => {
        if (s.playhead === prev.playhead && s.pxPerSec === prev.pxPerSec) return
        const el = scrollRef.current
        if (!el || !s.playing) return
        const x = s.playhead * s.pxPerSec
        const view = el.clientWidth - HEADER_W
        if (x < el.scrollLeft || x > el.scrollLeft + view - 20) el.scrollLeft = Math.max(0, x - 40)
      }),
    []
  )

  // A press on empty space (on a track, or below the last one) starts a selection rectangle.
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement
    // Presses in a clip's menu bubble up to here too, though the menu is drawn elsewhere.
    if (e.button !== 0 || !e.currentTarget.contains(target) || target.closest('[data-clip-id], [data-transition], [data-timeline-fixed]')) return
    startMarquee(e, e.currentTarget, setMarquee)
  }

  return (
    <div ref={scrollRef} data-timeline-scroll className="relative min-h-0 flex-1 overflow-auto bg-[#1f2023]">
      <div
        className="relative min-h-full"
        style={{ width: HEADER_W + contentW }}
        onPointerDown={onPointerDown}
      >
        {/* Ruler row */}
        <div data-timeline-fixed className="sticky top-0 z-20 flex" style={{ height: RULER_H }}>
          <div className="sticky left-0 z-30 flex shrink-0 items-center gap-1 border-b border-r border-line bg-panel px-2" style={{ width: HEADER_W }}>
            <AddTrackMenu />
            <span className="text-[11px] text-fg-dim">Tracks</span>
          </div>
          <Ruler width={contentW} viewLeft={view.left} viewWidth={view.width} />
        </div>

        {tracks.map((t, i) => {
          const h = trackHeight(t)
          return (
            <div key={t.id} className="flex">
              <div data-timeline-fixed className={cn('sticky left-0 z-20 shrink-0', i === firstAudioIndex && divider)} style={{ width: HEADER_W }}>
                <TrackHeader track={t} height={h} />
              </div>
              <div className={cn(i === firstAudioIndex && divider)}>
                <TrackLane track={t} width={contentW} height={h} view={view} />
              </div>
            </div>
          )
        })}

        <Playhead />
        <SnapLine />

        {marquee && (
          <div
            className="pointer-events-none absolute z-[25] border border-accent bg-accent/10"
            data-marquee
            style={marquee}
          />
        )}
      </div>
    </div>
  )
}
