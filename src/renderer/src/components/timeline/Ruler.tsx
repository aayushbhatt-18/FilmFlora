import { memo, useMemo, useRef } from 'react'
import { formatRulerLabel } from '@engine/timecode'
import { useEditor } from '@renderer/store/editorStore'
import { rulerSteps, RULER_H } from './constants'

/** Tiles of this many viewport widths are drawn, so small scrolls don't re-render the ticks. */
const TILE_SCREENS = 3

/**
 * Tick marks and labels for the visible part of the ruler only. The drawn range
 * snaps to tiles, so ticks re-render only when scrolling crosses a tile edge.
 */
const Ticks = memo(function Ticks({ from, to, pxPerSec, fps }: { from: number; to: number; pxPerSec: number; fps: number }) {
  const { major, minor, showFrames } = rulerSteps(pxPerSec, fps)
  const ticks = useMemo(() => {
    const out: { x: number; major: boolean; label?: string }[] = []
    const perMajor = Math.round(major / minor)
    const first = Math.max(0, Math.floor(from / pxPerSec / minor))
    const last = Math.ceil(to / pxPerSec / minor)
    for (let i = first; i <= last; i++) {
      const t = i * minor
      const isMajor = i % perMajor === 0
      out.push({ x: t * pxPerSec - from, major: isMajor, label: isMajor ? formatRulerLabel(t, fps, showFrames) : undefined })
    }
    return out
  }, [from, to, pxPerSec, fps, major, minor, showFrames])

  return (
    <svg className="pointer-events-none absolute top-0" style={{ left: from }} width={Math.max(1, to - from)} height={RULER_H}>
      {ticks.map((tk, i) => (
        <g key={i}>
          <line x1={tk.x + 0.5} x2={tk.x + 0.5} y1={tk.major ? RULER_H - 12 : RULER_H - 6} y2={RULER_H} stroke={tk.major ? '#6c6e76' : '#4a4b52'} />
          {tk.label && (
            <text x={tk.x + 4} y={13} fill="#9a9ca3" fontSize="10" fontFamily="var(--font-mono)">
              {tk.label}
            </text>
          )}
        </g>
      ))}
    </svg>
  )
})

function PlayheadHead({ pxPerSec }: { pxPerSec: number }) {
  const playhead = useEditor((s) => s.playhead)
  return (
    <div className="pointer-events-none absolute bottom-0 top-0 z-[2] w-px" style={{ left: playhead * pxPerSec }}>
      <svg viewBox="0 0 13 18" className="absolute bottom-0 -left-[6px] h-[18px] w-[13px] drop-shadow">
        <path d="M1 1h11v10l-5.5 6L1 11z" fill="#FF4D4F" />
      </svg>
      <div className="absolute bottom-0 left-0 top-0 w-px bg-playhead" />
    </div>
  )
}

export function Ruler({ width, viewLeft, viewWidth }: { width: number; viewLeft: number; viewWidth: number }) {
  const pxPerSec = useEditor((s) => s.pxPerSec)
  const fps = useEditor((s) => s.sequence.fps)
  const markers = useEditor((s) => s.sequence.markers)
  const inPoint = useEditor((s) => s.inPoint)
  const outPoint = useEditor((s) => s.outPoint)
  const seek = useEditor((s) => s.seek)
  const pause = useEditor((s) => s.pause)
  const removeMarker = useEditor((s) => s.removeMarker)
  const ref = useRef<HTMLDivElement>(null)

  const seekTo = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect()
    seek(Math.max(0, (clientX - r.left) / pxPerSec))
  }

  const rangeEnd = outPoint ?? (inPoint !== null ? width / pxPerSec : null)

  return (
    <div
      ref={ref}
      className="relative h-full cursor-pointer border-b border-line bg-panel-2"
      style={{ width }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        pause()
        e.currentTarget.setPointerCapture(e.pointerId)
        seekTo(e.clientX)
      }}
      onPointerMove={(e) => e.buttons === 1 && seekTo(e.clientX)}
    >
      {(inPoint !== null || outPoint !== null) && rangeEnd !== null && (
        <div
          className="absolute bottom-0 top-[16px] border-x-2 border-accent bg-accent/20"
          style={{ left: (inPoint ?? 0) * pxPerSec, width: Math.max(2, (rangeEnd - (inPoint ?? 0)) * pxPerSec) }}
          title="In / Out range (Alt+X to clear)"
        />
      )}
      {(() => {
        const tile = Math.max(1, viewWidth * TILE_SCREENS)
        const from = Math.max(0, Math.floor((viewLeft - viewWidth) / tile) * tile)
        const to = Math.min(width, from + tile + 2 * viewWidth)
        return <Ticks from={from} to={to} pxPerSec={pxPerSec} fps={fps} />
      })()}
      <PlayheadHead pxPerSec={pxPerSec} />
      {markers.map((m) => (
        <button
          key={m.id}
          title={`${m.label} — double-click to remove`}
          className={m.beat ? 'absolute bottom-0 h-2.5 w-1 -translate-x-1/2' : 'absolute bottom-0 h-3 w-3 -translate-x-1/2'}
          data-beat={m.beat || undefined}
          style={{ left: m.time * pxPerSec }}
          onPointerDown={(e) => {
            e.stopPropagation()
            seek(m.time)
          }}
          onDoubleClick={() => removeMarker(m.id)}
        >
          {m.beat ? (
            <span className="block h-full w-[2px] rounded-t" style={{ backgroundColor: m.color }} />
          ) : (
            <svg viewBox="0 0 12 12" className="h-3 w-3">
              <path d="M1 0h10v7l-5 5-5-5z" fill={m.color} />
            </svg>
          )}
        </button>
      ))}
    </div>
  )
}
