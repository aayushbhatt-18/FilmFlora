import { checkPresets } from '@renderer/components/preview/presetCheck'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Popover } from 'radix-ui'
import { Camera, Expand, Grid3x3, Pause, Play, Repeat, Shrink, Square, SquareDashed, StepBack, StepForward, Volume1, Volume2, VolumeX } from 'lucide-react'
import type { Clip, Sequence } from '@shared/project'
import { formatTimecode } from '@engine/timecode'
import { sequenceDuration } from '@engine/timeline'
import { useEditor, selectDuration, type PreviewQuality, type PreviewZoom } from '@renderer/store/editorStore'
import { IconButton, menuContentClass, SelectField, Slider, Tip } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'
import { Canvas2DRenderer } from './compositor2d'
import { boxCorners, clipGeometry, hitTest, syncVideoPool, visibleClipsAt, type FrameOptions } from './layers'
import { cropForAspect, editedClip, gestureValues, startCrop as startCropGesture, startMove, startRotate, startScale, type CropEdge, type Gesture } from './transformGestures'
import { GLCompositor } from './gl/glCompositor'
import type { PreviewRenderer } from './renderer'
import { activeRenderer, readPreviewStats, recordPaint, resetPaintStats, setActiveRenderer } from './previewStats'
import { onLottieReady } from '@renderer/lib/stickers/lottie'
import { TextEditor } from './TextEditor'
import { PlayerTools, TOOL_SLOT } from './PlayerTools'
import { addPainter, frameInterval, invalidate } from '@renderer/lib/playback/loop'
import { transportState } from '@renderer/lib/playback/transport'
import { resetVideoStats } from '@renderer/lib/playback/videoSources'

window.__filmfloraPreview = { store: useEditor, checkPresets,
  read: readPreviewStats,
  reset: () => {
    resetPaintStats()
    resetVideoStats()
  },
  sample: (w, h) => {
    const r = activeRenderer()
    if (!r) return null
    const s = useEditor.getState()
    const frame = r.capture(s.sequence, s.playhead, { media: s.media, useProxies: s.useProxies }, w, h)
    return Array.from(frame.getContext('2d')!.getImageData(0, 0, w, h).data)
  }
}

onLottieReady(() => invalidate())

const QUALITY_SCALE: Record<PreviewQuality, number> = { full: 1, half: 0.5, quarter: 0.25 }
const QUALITY_LABEL: Record<PreviewQuality, string> = { full: 'Full', half: '1/2', quarter: '1/4' }
const ZOOM_LABEL: Record<PreviewZoom, string> = { fit: 'Fit', '50': '50%', '100': '100%', '200': '200%' }

/** Fits the sequence frame into the stage (or applies a fixed zoom). */
function useFrameSize(stage: HTMLDivElement | null, resolution: Sequence['resolution'], zoom: PreviewZoom) {
  const [box, setBox] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    if (!stage) return
    const ro = new ResizeObserver(([entry]) => setBox({ w: entry.contentRect.width, h: entry.contentRect.height }))
    ro.observe(stage)
    return () => ro.disconnect()
  }, [stage])
  const { width: W, height: H } = resolution
  if (zoom !== 'fit') {
    const z = Number(zoom) / 100 / window.devicePixelRatio
    return { w: Math.round(W * z), h: Math.round(H * z) }
  }
  const pad = 16
  const s = Math.max(0, Math.min((box.w - pad * 2) / W, (box.h - pad * 2) / H))
  return { w: Math.floor(W * s), h: Math.floor(H * s) }
}

function Guides({ grid, safe }: { grid: boolean; safe: boolean }) {
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full" viewBox="0 0 100 100" preserveAspectRatio="none">
      {grid && (
        <g stroke="rgba(255,255,255,0.35)" strokeWidth="0.25" vectorEffect="non-scaling-stroke">
          <line x1="33.333" y1="0" x2="33.333" y2="100" vectorEffect="non-scaling-stroke" />
          <line x1="66.666" y1="0" x2="66.666" y2="100" vectorEffect="non-scaling-stroke" />
          <line x1="0" y1="33.333" x2="100" y2="33.333" vectorEffect="non-scaling-stroke" />
          <line x1="0" y1="66.666" x2="100" y2="66.666" vectorEffect="non-scaling-stroke" />
        </g>
      )}
      {safe && (
        <g fill="none" strokeDasharray="4 3" vectorEffect="non-scaling-stroke">
          {/* Action-safe 90% and title-safe 80% */}
          <rect x="5" y="5" width="90" height="90" stroke="rgba(0,209,193,0.7)" vectorEffect="non-scaling-stroke" />
          <rect x="10" y="10" width="80" height="80" stroke="rgba(245,184,61,0.7)" vectorEffect="non-scaling-stroke" />
        </g>
      )}
    </svg>
  )
}

/** The Canvas 2D fallback renders at most this wide (reduced quality keeps it interactive). */
const CPU_MAX_WIDTH = 960

/**
 * Canvas + transform overlay. Clicking selects the topmost layer under the
 * cursor; dragging it moves it (snapping its centre to the frame's centre
 * lines; Alt turns snapping off, Shift locks the axis). Corner handles scale,
 * the knob above the box rotates (Shift: 15° steps). In crop mode (Crop &
 * Zoom) the whole picture shows with eight crop handles. Every edit goes
 * through the store, so keyframed properties get a keyframe at the playhead.
 *
 * Drawing happens in the shared frame loop, not in React: the transport moves
 * the playhead and the frame is painted in the same animation frame.
 */
function PreviewCanvas({ width, height }: { width: number; height: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const sequence = useEditor((s) => s.sequence)
  const playhead = useEditor((s) => s.playhead)
  const quality = useEditor((s) => s.previewQuality)
  const gpuPreview = useEditor((s) => s.gpuPreview)
  const selectedIds = useEditor((s) => s.selectedClipIds)
  const selectClip = useEditor((s) => s.selectClip)
  const clearSelection = useEditor((s) => s.clearSelection)
  const setClipProps = useEditor((s) => s.setClipProps)
  const cropClipId = useEditor((s) => s.cropClipId)
  const editingId = useEditor((s) => s.editingTextId)
  const tool = useEditor((s) => s.playerTool)
  const gestureRef = useRef<Gesture | null>(null)
  const [guides, setGuides] = useState<{ v: boolean; h: boolean } | null>(null)
  // Visual clips on screen at the playhead, in their animated state.
  const visible = visibleClipsAt(sequence, playhead)
  // WebGL2 unless turned off or it failed on this machine (then the canvas is re-created for 2D).
  const [glFailed, setGlFailed] = useState(false)
  const kind: PreviewRenderer['kind'] = gpuPreview && !glFailed ? 'webgl2' : 'canvas2d'

  const dpr = window.devicePixelRatio || 1
  let pxW = Math.max(1, Math.round(width * dpr * QUALITY_SCALE[quality]))
  let pxH = Math.max(1, Math.round(height * dpr * QUALITY_SCALE[quality]))
  if (kind === 'canvas2d' && pxW > CPU_MAX_WIDTH) {
    pxH = Math.max(1, Math.round((pxH * CPU_MAX_WIDTH) / pxW))
    pxW = CPU_MAX_WIDTH
  }

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let renderer: PreviewRenderer
    if (kind === 'webgl2') {
      try {
        const gl = new GLCompositor(canvas)
        gl.onFatal = (reason) => {
          console.warn('[preview] WebGL2 failed, falling back to Canvas 2D:', reason)
          useEditor.getState().pushToast('The graphics driver stopped responding, so the preview switched to the slower CPU renderer.', 'warning')
          setGlFailed(true)
        }
        renderer = gl
      } catch (err) {
        console.warn('[preview] WebGL2 unavailable, using Canvas 2D:', err)
        useEditor.getState().pushToast("This computer's graphics driver doesn't support WebGL2, so the preview uses a slower CPU renderer at reduced quality.", 'warning')
        setGlFailed(true)
        return
      }
    } else {
      renderer = new Canvas2DRenderer(canvas)
    }
    setActiveRenderer(renderer)

    const paint = (now: number) => {
      const s = useEditor.getState()
      const tr = transportState()
      const opts: FrameOptions = {
        media: s.media,
        useProxies: s.useProxies,
        onAsync: invalidate,
        playing: tr.playing,
        untilStart: tr.untilStart,
        rate: tr.rate,
        lead: (frameInterval() / 1000) * Math.abs(tr.rate),
        uncropId: s.cropClipId,
        plainId: s.playerTool?.kind === 'cut' ? s.playerTool.clipId : null,
        matteId: s.matteId,
        compare: s.compare,
        hideId: s.editingTextId
      }
      const t0 = performance.now()
      renderer.render(s.sequence, s.playhead, opts)
      syncVideoPool(s.sequence, s.playhead, opts)
      if (tr.playing) recordPaint(now, performance.now() - t0)
    }
    const offPainter = addPainter(paint)
    invalidate()
    return () => {
      offPainter()
      setActiveRenderer(null)
      renderer.dispose()
    }
  }, [kind])

  // A resized canvas is cleared by the browser: paint again.
  useLayoutEffect(() => invalidate(), [pxW, pxH])

  const toSeq = (e: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current!.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * sequence.resolution.width,
      y: ((e.clientY - rect.top) / rect.height) * sequence.resolution.height
    }
  }

  // Crop mode applies only while its clip is selected and on screen.
  const cropping = !!cropClipId && selectedIds.includes(cropClipId) && visible.some((c) => c.id === cropClipId)
  useEffect(() => {
    if (cropClipId && !selectedIds.includes(cropClipId)) useEditor.getState().endCrop()
  }, [cropClipId, selectedIds])

  const begin = (e: React.PointerEvent, g: Gesture) => {
    e.stopPropagation()
    gestureRef.current = g
    ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
  }
  const clipById = (id: string) => sequence.clips.find((c) => c.id === id)
  const editable = (c: Clip) => !sequence.tracks.find((t) => t.id === c.trackId)?.locked

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    const p = toSeq(e)
    if (cropping) {
      const c = clipById(cropClipId!)
      if (c && editable(c)) begin(e, startCropGesture(c, sequence, playhead, 'move', p.x, p.y))
      return
    }
    const hit = hitTest(sequence, playhead, p.x, p.y)
    if (!hit) {
      clearSelection()
      return
    }
    if (!selectedIds.includes(hit.id)) selectClip(hit.id)
    const raw = clipById(hit.id)
    if (!raw || !editable(raw)) return
    begin(e, startMove(raw, playhead, p.x, p.y))
  }
  const onHandleDown = (e: React.PointerEvent, id: string, handle: string) => {
    if (e.button !== 0) return
    const c = clipById(id)
    if (!c || !editable(c)) return
    const p = toSeq(e)
    if (handle === 'rotate') begin(e, startRotate(c, sequence, playhead, p.x, p.y))
    else if (handle === 'scale') begin(e, startScale(c, sequence, playhead, p.x, p.y))
    else begin(e, startCropGesture(c, sequence, playhead, handle as CropEdge, p.x, p.y))
  }
  const onPointerMove = (e: React.PointerEvent) => {
    const g = gestureRef.current
    if (!g) return
    // A button released outside the window (Alt-Tab) ends the drag.
    if (e.buttons === 0) {
      endDrag()
      return
    }
    const p = toSeq(e)
    const r = gestureValues(g, p.x, p.y, { shift: e.shiftKey, snap: !e.altKey })
    setGuides(r.guides && (r.guides.v || r.guides.h) ? r.guides : null)
    setClipProps(g.id, r.values, `${g.kind}:${g.id}`)
  }
  const endDrag = () => {
    gestureRef.current = null
    setGuides(null)
  }

  // Handles for selected visual clips visible at the playhead (their animated state).
  const sx = width / sequence.resolution.width
  const sy = height / sequence.resolution.height
  const toScreen = ([x, y]: [number, number]): [number, number] => [x * sx, y * sy]
  const boxes = visible
    .filter((c) => !tool && selectedIds.includes(c.id) && c.id !== editingId)
    .map((c) => {
      const g = clipGeometry(c, sequence, cropping && c.id === cropClipId)
      const corners = boxCorners(g).map(toScreen)
      // Rotation handle: beyond the middle of the top edge, away from the centre.
      const top: [number, number] = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2]
      const cx = g.cx * sx
      const cy = g.cy * sy
      const len = Math.hypot(top[0] - cx, top[1] - cy) || 1
      const knob: [number, number] = [top[0] + ((top[0] - cx) / len) * 24, top[1] + ((top[1] - cy) / len) * 24]
      return { id: c.id, kind: c.kind, corners, top, knob, cropBox: cropping && c.id === cropClipId ? boxCorners(clipGeometry(c, sequence)).map(toScreen) : null }
    })

  const pts = (cs: [number, number][]) => cs.map((p) => p.join(',')).join(' ')
  const mid = (a: [number, number], b: [number, number]): [number, number] => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const CROP_HANDLES: { edge: CropEdge; at: (c: [number, number][]) => [number, number]; cursor: string }[] = [
    { edge: 'tl', at: (c) => c[0], cursor: 'nwse-resize' },
    { edge: 't', at: (c) => mid(c[0], c[1]), cursor: 'ns-resize' },
    { edge: 'tr', at: (c) => c[1], cursor: 'nesw-resize' },
    { edge: 'r', at: (c) => mid(c[1], c[2]), cursor: 'ew-resize' },
    { edge: 'br', at: (c) => c[2], cursor: 'nwse-resize' },
    { edge: 'b', at: (c) => mid(c[2], c[3]), cursor: 'ns-resize' },
    { edge: 'bl', at: (c) => c[3], cursor: 'nesw-resize' },
    { edge: 'l', at: (c) => mid(c[3], c[0]), cursor: 'ew-resize' }
  ]

  return (
    <div className="relative" style={{ width, height }}>
      <canvas
        // A canvas can only ever have one context type: switching renderer needs a new element.
        key={kind}
        ref={canvasRef}
        width={pxW}
        height={pxH}
        style={{ width, height }}
        data-renderer={kind}
        aria-label="Preview"
        className={cn('block bg-black', cropping ? 'cursor-move' : 'cursor-default')}
        onDoubleClick={(e) => {
          const p = toSeq(e)
          const hit = cropping ? undefined : hitTest(sequence, playhead, p.x, p.y)
          if (hit?.kind !== 'title' || !editable(hit)) return
          endDrag()
          useEditor.getState().editText(hit.id)
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
      />
      <svg className="pointer-events-none absolute inset-0 overflow-visible" width={width} height={height} data-testid="transform-overlay">
        {guides?.v && <line x1={width / 2} y1={0} x2={width / 2} y2={height} stroke="#F5B83D" strokeWidth="1" strokeDasharray="4 3" />}
        {guides?.h && <line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke="#F5B83D" strokeWidth="1" strokeDasharray="4 3" />}
        {boxes.map((o) =>
          o.cropBox ? (
            <g key={o.id} data-crop-box={o.id}>
              {/* Dim what the crop removes; the whole picture shows while cropping. */}
              <path d={`M${pts(o.corners)}Z M${pts(o.cropBox)}Z`} fill="rgba(0,0,0,0.55)" fillRule="evenodd" />
              <polygon points={pts(o.corners)} fill="none" stroke="rgba(255,255,255,0.5)" strokeDasharray="4 3" strokeWidth="1" />
              <polygon points={pts(o.cropBox)} fill="none" stroke="#00D1C1" strokeWidth="1.5" />
              {CROP_HANDLES.map((h) => {
                const [x, y] = h.at(o.cropBox!)
                return (
                  <rect
                    key={h.edge}
                    data-handle={`crop-${h.edge}`}
                    x={x - 5}
                    y={y - 5}
                    width="10"
                    height="10"
                    fill="#fff"
                    stroke="#00D1C1"
                    strokeWidth="1.5"
                    className="pointer-events-auto"
                    style={{ cursor: h.cursor }}
                    onPointerDown={(e) => onHandleDown(e, o.id, h.edge)}
                    onPointerMove={onPointerMove}
                    onPointerUp={endDrag}
                    onPointerCancel={endDrag}
                    onLostPointerCapture={endDrag}
                  />
                )
              })}
            </g>
          ) : (
            <g key={o.id}>
              <polygon points={pts(o.corners)} fill="none" stroke="#00D1C1" strokeWidth="1.5" />
              <line x1={o.top[0]} y1={o.top[1]} x2={o.knob[0]} y2={o.knob[1]} stroke="#00D1C1" strokeWidth="1.5" />
              <circle
                data-handle="rotate"
                cx={o.knob[0]}
                cy={o.knob[1]}
                r="5.5"
                fill="#fff"
                stroke="#00D1C1"
                strokeWidth="1.5"
                className="pointer-events-auto cursor-grab"
                onPointerDown={(e) => onHandleDown(e, o.id, 'rotate')}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onLostPointerCapture={endDrag}
              >
                <title>Rotate (Shift: 15° steps)</title>
              </circle>
              {o.corners.map(([x, y], i) => (
                <rect
                  key={i}
                  data-handle="scale"
                  x={x - 5}
                  y={y - 5}
                  width="10"
                  height="10"
                  fill="#fff"
                  stroke="#00D1C1"
                  strokeWidth="1.5"
                  className="pointer-events-auto"
                  style={{ cursor: i % 2 === 0 ? 'nwse-resize' : 'nesw-resize' }}
                  onPointerDown={(e) => onHandleDown(e, o.id, 'scale')}
                  onPointerMove={onPointerMove}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                  onLostPointerCapture={endDrag}
                >
                  <title>Scale</title>
                </rect>
              ))}
            </g>
          )
        )}
      </svg>
      <PlayerTools width={width} height={height} />
      <TextEditor width={width} />
      {cropping && <CropBar clipId={cropClipId!} />}
      {kind === 'webgl2' && <CompareDivider />}
    </div>
  )
}

/** The draggable before/after line of the Color tab's split view. */
function CompareDivider() {
  const compare = useEditor((s) => s.compare)
  const setCompare = useEditor((s) => s.setCompare)
  if (compare === null) return null
  const label = 'absolute top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-semibold text-white'
  return (
    <div className="pointer-events-none absolute inset-0">
      <span className={cn(label, 'left-2')}>Before</span>
      <span className={cn(label, 'right-2')}>After</span>
      <div
        role="slider"
        aria-label="Before/after position"
        aria-valuenow={Math.round(compare * 100)}
        className="pointer-events-auto absolute inset-y-0 -ml-2 flex w-4 cursor-ew-resize touch-none justify-center"
        style={{ left: `${compare * 100}%` }}
        onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
        onPointerMove={(e) => {
          if (e.buttons !== 1) return
          const r = e.currentTarget.parentElement!.getBoundingClientRect()
          setCompare(Math.min(0.98, Math.max(0.02, (e.clientX - r.left) / r.width)))
        }}
      >
        <span className="h-full w-0.5 bg-white shadow" />
      </div>
    </div>
  )
}

/** Shown over the player while cropping: aspect presets, reset and Done. */
function CropBar({ clipId }: { clipId: string }) {
  const sequence = useEditor((s) => s.sequence)
  const setClipProps = useEditor((s) => s.setClipProps)
  const endCrop = useEditor((s) => s.endCrop)
  const clip = sequence.clips.find((c) => c.id === clipId)
  if (!clip) return null
  const { width: W, height: H } = sequence.resolution
  const presets: [string, number | null][] = [
    ['Free', null],
    ['Frame', W / H],
    ['16:9', 16 / 9],
    ['4:3', 4 / 3],
    ['1:1', 1],
    ['9:16', 9 / 16]
  ]
  return (
    <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-md border border-line bg-panel/95 p-1 shadow-lg" role="toolbar" aria-label="Crop">
      <span className="px-1.5 text-[11px] text-fg-muted">Crop</span>
      {presets.map(([label, aspect]) => (
        <button
          key={label}
          type="button"
          className="h-6 rounded px-2 text-[11px] text-fg-muted hover:bg-hover hover:text-fg"
          onClick={() => setClipProps(clip.id, cropForAspect(editedClip(clip, useEditor.getState().playhead), sequence, aspect))}
        >
          {label === 'Free' ? 'Reset' : label}
        </button>
      ))}
      <button type="button" className="ml-1 h-6 rounded bg-accent px-3 text-[11px] font-semibold text-black hover:brightness-110" onClick={endCrop}>
        Done
      </button>
    </div>
  )
}

function Timecodes() {
  const playhead = useEditor((s) => s.playhead)
  const duration = useEditor(selectDuration)
  const fps = useEditor((s) => s.sequence.fps)
  return (
    <div data-timecodes className="flex items-center gap-1 font-mono text-[12px] tabular-nums">
      <span className="text-accent">{formatTimecode(playhead, fps)}</span>
      <span className="text-fg-dim">/</span>
      <span className="text-fg-muted">{formatTimecode(duration, fps)}</span>
    </div>
  )
}

function ScrubBar() {
  const playhead = useEditor((s) => s.playhead)
  const duration = useEditor(selectDuration)
  const inPoint = useEditor((s) => s.inPoint)
  const outPoint = useEditor((s) => s.outPoint)
  const seek = useEditor((s) => s.seek)
  const ref = useRef<HTMLDivElement>(null)
  const pct = (t: number) => `${duration > 0 ? (t / duration) * 100 : 0}%`

  const seekFromEvent = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect()
    seek(((e.clientX - r.left) / r.width) * duration)
  }

  return (
    <div
      ref={ref}
      className="group relative mx-3 h-3 shrink-0 cursor-pointer"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        seekFromEvent(e)
      }}
      onPointerMove={(e) => e.buttons === 1 && seekFromEvent(e)}
    >
      <div className="absolute inset-x-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-[#45464d]" />
      {(inPoint !== null || outPoint !== null) && (
        <div className="absolute top-1/2 h-[3px] -translate-y-1/2 bg-accent/40" style={{ left: pct(inPoint ?? 0), right: `calc(100% - ${pct(outPoint ?? duration)})` }} />
      )}
      <div className="absolute left-0 top-1/2 h-[3px] -translate-y-1/2 rounded-full bg-accent" style={{ width: pct(playhead) }} />
      <div className="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow opacity-0 transition-opacity group-hover:opacity-100" style={{ left: pct(playhead) }} />
    </div>
  )
}

function VolumeControl() {
  const volume = useEditor((s) => s.volume)
  const muted = useEditor((s) => s.muted)
  const setVolume = useEditor((s) => s.setVolume)
  const toggleMute = useEditor((s) => s.toggleMute)
  const Icon = muted || volume === 0 ? VolumeX : volume < 0.5 ? Volume1 : Volume2
  return (
    <Popover.Root>
      <Tip label="Volume">
        <Popover.Trigger className="inline-flex h-7 w-7 items-center justify-center rounded text-fg-muted outline-none hover:bg-hover hover:text-fg">
          <Icon size={16} />
        </Popover.Trigger>
      </Tip>
      <Popover.Portal>
        <Popover.Content side="top" align="end" sideOffset={6} className={cn(menuContentClass, 'flex w-[200px] items-center gap-2 p-3')}>
          <IconButton label={muted ? 'Unmute' : 'Mute'} size="sm" onClick={toggleMute}>
            <Icon size={14} />
          </IconButton>
          <Slider value={muted ? 0 : Math.round(volume * 100)} min={0} max={100} step={1} onChange={(v) => setVolume(v / 100)} label="Preview volume" />
          <span className="w-8 text-right text-[11px] tabular-nums text-fg-muted">{muted ? 0 : Math.round(volume * 100)}</span>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}

export function PreviewPlayer() {
  const [stage, setStage] = useState<HTMLDivElement | null>(null)
  const shellRef = useRef<HTMLDivElement>(null)
  // Not the whole sequence: it changes with every step of a drag on the timeline.
  const resolution = useEditor((s) => s.sequence.resolution)
  const fps = useEditor((s) => s.sequence.fps)
  const empty = useEditor((s) => sequenceDuration(s.sequence) === 0)
  const playing = useEditor((s) => s.playing)
  const playRate = useEditor((s) => s.playRate)
  const loop = useEditor((s) => s.loop)
  const quality = useEditor((s) => s.previewQuality)
  const zoom = useEditor((s) => s.previewZoom)
  const showGrid = useEditor((s) => s.showGrid)
  const showSafe = useEditor((s) => s.showSafeAreas)
  const projectName = useEditor((s) => s.projectName)
  const tool = useEditor((s) => s.playerTool)
  const a = useEditor.getState()
  const frame = useFrameSize(stage, resolution, zoom)
  const [fullscreen, setFullscreen] = useState(false)

  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === shellRef.current)
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const toggleFullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen()
    else void shellRef.current?.requestFullscreen()
  }

  const snapshot = useCallback(async () => {
    const s = useEditor.getState()
    const renderer = activeRenderer()
    if (!renderer) return
    const name = `${s.projectName} ${formatTimecode(s.playhead, s.sequence.fps).replace(/:/g, '-')}`
    try {
      // Rendered at full sequence resolution, whatever the preview quality, by the same compositor.
      const frame = renderer.capture(s.sequence, s.playhead, { media: s.media, useProxies: s.useProxies }, s.sequence.resolution.width, s.sequence.resolution.height)
      const result = await window.filmflora.saveSnapshot(frame.toDataURL('image/png'), name)
      if (result.saved) s.pushToast(`Snapshot saved to ${result.filePath}`, 'success')
    } catch (err) {
      s.pushToast(`Could not save snapshot: ${(err as Error).message}`, 'warning')
    }
  }, [])

  return (
    <div ref={shellRef} className="flex h-full min-w-0 flex-col bg-panel">
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-[12px] font-medium text-fg">Player</span>
        <span className="text-[11px] text-fg-dim">
          {resolution.width}×{resolution.height} · {fps} fps
        </span>
        {playing && playRate !== 1 && <span className="rounded bg-accent/15 px-1.5 text-[10px] font-semibold text-accent">{playRate > 0 ? `${playRate}×` : `◀ ${-playRate}×`}</span>}
        <div id={TOOL_SLOT} className="ml-auto flex min-w-0 justify-end" />
        {!tool && <span className="truncate text-[11px] text-fg-dim">{projectName}</span>}
      </div>

      <div ref={setStage} className={cn('relative flex min-h-0 flex-1 bg-[#141518]', zoom === 'fit' ? 'items-center justify-center overflow-hidden' : 'overflow-auto')}>
        {frame.w > 0 && frame.h > 0 && (
          <div className={cn('relative shadow-[0_0_0_1px_rgba(255,255,255,0.06)]', zoom !== 'fit' && 'm-auto shrink-0')} style={{ width: frame.w, height: frame.h }}>
            <PreviewCanvas width={frame.w} height={frame.h} />
            <Guides grid={showGrid} safe={showSafe} />
            {empty && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center text-fg-dim">
                <span className="text-[13px] text-fg-muted">Your timeline is empty</span>
                <span className="text-[11px]">Drag media, titles or stickers from the library onto the timeline</span>
              </div>
            )}
          </div>
        )}
      </div>

      <ScrubBar />
      {/* In a narrow player the view options move to a second row. */}
      <div className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-1 px-2 py-0.5">
        <div className="flex flex-1 items-center whitespace-nowrap">
          <Timecodes />
        </div>
        <div className="flex items-center gap-0.5">
          <IconButton label="Previous frame" action="prevFrame" onClick={() => a.stepFrames(-1)} tipSide="top">
            <StepBack size={16} />
          </IconButton>
          <IconButton label={playing ? 'Pause' : 'Play'} action="play" size="lg" onClick={a.togglePlay} tipSide="top" className="text-fg">
            {playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
          </IconButton>
          <IconButton label="Next frame" action="nextFrame" onClick={() => a.stepFrames(1)} tipSide="top">
            <StepForward size={16} />
          </IconButton>
          <IconButton label="Stop" onClick={a.stop} tipSide="top">
            <Square size={14} fill="currentColor" />
          </IconButton>
          <IconButton label="Loop playback" active={loop} onClick={() => a.setLoop(!loop)} tipSide="top">
            <Repeat size={15} />
          </IconButton>
        </div>
        <div className="flex flex-1 items-center justify-end gap-0.5">
          <Tip label="Preview quality" side="top">
            <span>
              <SelectField
                value={quality}
                options={['full', 'half', 'quarter']}
                format={(v) => QUALITY_LABEL[v as PreviewQuality]}
                onChange={(v) => a.setPreviewQuality(v as PreviewQuality)}
                className="h-6 w-[64px] text-[11px]"
              />
            </span>
          </Tip>
          <Tip label="Preview zoom" side="top">
            <span>
              <SelectField
                value={zoom}
                options={['fit', '50', '100', '200']}
                format={(v) => ZOOM_LABEL[v as PreviewZoom]}
                onChange={(v) => a.setPreviewZoom(v as PreviewZoom)}
                className="h-6 w-[64px] text-[11px]"
              />
            </span>
          </Tip>
          <IconButton label="Grid" active={showGrid} onClick={a.toggleGrid} tipSide="top">
            <Grid3x3 size={15} />
          </IconButton>
          <IconButton label="Safe areas" active={showSafe} onClick={a.toggleSafeAreas} tipSide="top">
            <SquareDashed size={15} />
          </IconButton>
          <IconButton label="Snapshot (save frame as PNG)" onClick={snapshot} tipSide="top" disabled={empty}>
            <Camera size={15} />
          </IconButton>
          <VolumeControl />
          <IconButton label={fullscreen ? 'Exit full screen' : 'Full screen'} onClick={toggleFullscreen} tipSide="top">
            {fullscreen ? <Shrink size={15} /> : <Expand size={15} />}
          </IconButton>
        </div>
      </div>
    </div>
  )
}
