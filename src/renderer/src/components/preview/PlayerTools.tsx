import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import type { Clip } from '@shared/project'
import { formatPen, maskBox, maskOutline, parsePen, type PenPoint } from '@engine/mask'
import { getStr } from '@engine/properties'
import { applyCutout } from '@renderer/features/cutout'
import { useModels } from '@renderer/features/models'
import { ipcMessage } from '@renderer/features/tasks'
import { colorAt } from '@renderer/features/picture'
import { runTracking, spotInFrame } from '@renderer/features/tracking'
import { useEditor, type PlayerTool } from '@renderer/store/editorStore'
import { clipGeometry, setMediaLibrary, visibleClipsAt, type ClipGeometry } from './layers'

/**
 * Tools that use the player's picture: the box for motion tracking, mask
 * handles and the pen, and the chroma key colour picker. Drawn over the
 * canvas; positions convert between the screen and the clip's own picture.
 */

type Pt = [number, number]
const ACCENT = '#00D1C1'
/** Id of the element in the player's title row that holds a tool's buttons. */
export const TOOL_SLOT = 'player-tool-slot'

/** Converts between screen points and a clip's picture (unscaled pixels from its centre). */
function mapper(g: ClipGeometry, k: number) {
  const cos = Math.cos(g.rotation)
  const sin = Math.sin(g.rotation)
  return {
    toScreen: ([x, y]: Pt): Pt => {
      const [a, b] = [x * g.scaleX, y * g.scaleY]
      return [(g.cx + a * cos - b * sin) * k, (g.cy + a * sin + b * cos) * k]
    },
    toPicture: ([x, y]: Pt): Pt => {
      const [a, b] = [x / k - g.cx, y / k - g.cy]
      return [(a * cos + b * sin) / (g.scaleX || 1e-6), (-a * sin + b * cos) / (g.scaleY || 1e-6)]
    }
  }
}
type Mapper = ReturnType<typeof mapper>
const path = (pts: Pt[]) => pts.map((p) => p.map((v) => v.toFixed(1)).join(',')).join(' ')

interface ToolProps {
  clip: Clip
  g: ClipGeometry
  m: Mapper
  at: (e: { clientX: number; clientY: number }) => Pt
}

function Handle({ x, y, round, onDown, label, cursor = 'move', fill = '#fff' }: { x: number; y: number; round?: boolean; onDown: (e: RPointerEvent) => void; label: string; cursor?: string; fill?: string }) {
  return (
    <rect
      data-handle={label}
      x={x - 5}
      y={y - 5}
      width="10"
      height="10"
      rx={round ? 5 : 1}
      fill={fill}
      stroke={ACCENT}
      strokeWidth="1.5"
      style={{ cursor }}
      onPointerDown={(e) => {
        e.stopPropagation()
        onDown(e)
      }}
    >
      <title>{label}</title>
    </rect>
  )
}

/** One drag at a time: the handler gets the picture point under the cursor and the one it started from. */
function useDrag({ m, at }: Pick<ToolProps, 'm' | 'at'>) {
  const ref = useRef<{ from: Pt; move: (p: Pt, from: Pt, e: RPointerEvent) => void } | null>(null)
  return {
    begin: (e: RPointerEvent, move: (p: Pt, from: Pt, e: RPointerEvent) => void) => {
      if (e.button !== 0) return
      // The whole layer captures, so leaving a small handle doesn't end the drag.
      ;(e.currentTarget.closest('[data-tool]') as Element).setPointerCapture(e.pointerId)
      ref.current = { from: m.toPicture(at(e)), move }
    },
    props: {
      onPointerMove: (e: RPointerEvent) => {
        if (!ref.current) return
        if (e.buttons === 0) ref.current = null
        else ref.current.move(m.toPicture(at(e)), ref.current.from, e)
      },
      onPointerUp: () => {
        ref.current = null
      }
    }
  }
}

function TrackBox({ clip, g, m, at, tool }: ToolProps & { tool: Extract<PlayerTool, { kind: 'track' }> }) {
  const setTool = useEditor((s) => s.setPlayerTool)
  const { begin, props } = useDrag({ m, at })
  const b = tool.box
  const set = (x0: number, y0: number, x1: number, y1: number) => {
    const c = (v: number) => Math.min(1, Math.max(0, v))
    const [l, r] = [c(Math.min(x0, x1)), c(Math.max(x0, x1))]
    const [t, d] = [c(Math.min(y0, y1)), c(Math.max(y0, y1))]
    setTool({ ...tool, placed: true, box: { x: l, y: t, w: Math.max(0.01, r - l), h: Math.max(0.01, d - t) } })
  }
  const frac = ([x, y]: Pt): Pt => [x / g.w + 0.5, y / g.h + 0.5]
  const corner = (x: number, y: number) => m.toScreen([(x - 0.5) * g.w, (y - 0.5) * g.h])
  const cs = [corner(b.x, b.y), corner(b.x + b.w, b.y), corner(b.x + b.w, b.y + b.h), corner(b.x, b.y + b.h)]
  const fixed: Pt[] = [[b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [b.x, b.y], [b.x + b.w, b.y]]
  return (
    <>
      <svg
        data-tool="track"
        className="absolute inset-0 h-full w-full cursor-crosshair touch-none overflow-visible"
        onPointerDown={(e) =>
          // Dragging on the picture draws a new box.
          begin(e, (p, from) => set(...frac(from), ...frac(p)))
        }
        {...props}
      >
        <polygon
          data-track-box
          points={path(cs)}
          fill="rgba(0,209,193,0.12)"
          stroke={ACCENT}
          strokeWidth="1.5"
          className="cursor-move"
          // Until the user has drawn a box, a drag anywhere draws it.
          pointerEvents={tool.placed ? undefined : 'none'}
          strokeDasharray={tool.placed ? undefined : '5 4'}
          onPointerDown={(e) => {
            e.stopPropagation()
            begin(e, (p, from) => {
              const dx = Math.min(1 - b.x - b.w, Math.max(-b.x, (p[0] - from[0]) / g.w))
              const dy = Math.min(1 - b.y - b.h, Math.max(-b.y, (p[1] - from[1]) / g.h))
              setTool({ ...tool, box: { ...b, x: b.x + dx, y: b.y + dy } })
            })
          }}
        />
        {tool.placed && cs.map(([x, y], i) => (
          <Handle key={i} x={x} y={y} label="Resize" cursor="nwse-resize" onDown={(e) => begin(e, (p) => set(...fixed[i], ...frac(p)))} />
        ))}
      </svg>
      <ToolBar label="Motion tracking" hint={`Draw a box around the object in "${clip.name}"`}>
        <BarButton onClick={() => setTool(null)}>Cancel</BarButton>
        <BarButton primary disabled={!tool.placed} onClick={() => void runTracking()}>
          Track
        </BarButton>
      </ToolBar>
    </>
  )
}

function MaskEditor({ clip, g, m, at, tool }: ToolProps & { tool: Extract<PlayerTool, { kind: 'mask' }> }) {
  const setProps = useEditor((s) => s.setClipProps)
  const setTool = useEditor((s) => s.setPlayerTool)
  const { begin, props } = useDrag({ m, at })
  const shape = getStr(clip, 'maskShape')
  const pen = shape === 'pen'
  const pts = pen ? parsePen(getStr(clip, 'maskPath')) : []
  const [active, setActive] = useState(-1)
  const b = maskBox(clip, g.w, g.h)
  const cos = Math.cos(b.rot)
  const sin = Math.sin(b.rot)
  /** Between the mask's own box (−0.5..0.5) and the picture. */
  const out = (x: number, y: number): Pt => [b.cx + x * b.w * cos - y * b.h * sin, b.cy + x * b.w * sin + y * b.h * cos]
  const into = ([x, y]: Pt): Pt => {
    const [dx, dy] = [x - b.cx, y - b.cy]
    return [(dx * cos + dy * sin) / b.w, (-dx * sin + dy * cos) / b.h]
  }
  const penAt = (p: Pt): Pt => {
    const [x, y] = into(p)
    return [x + 0.5, y + 0.5]
  }
  const key = `mask:${clip.id}`
  const write = (next: PenPoint[]) => setProps(clip.id, { maskPath: formatPen(next) }, key)
  const outline = maskOutline(clip, g.w, g.h)
  const drawing = pen && !!tool.drawing

  const addPoint = (e: RPointerEvent) => {
    const p = m.toPicture(at(e))
    const [x, y] = penAt(p)
    if (pts.length >= 3) {
      const first = m.toScreen(out(pts[0].x - 0.5, pts[0].y - 0.5))
      const here = at(e)
      if (Math.hypot(first[0] - here[0], first[1] - here[1]) < 12) {
        setTool({ ...tool, drawing: undefined })
        return
      }
    }
    if (pts.length >= 40) return
    const next = [...pts, { x, y, ix: 0, iy: 0, ox: 0, oy: 0 }]
    write(next)
    // Dragging while placing a point pulls out its curve handles.
    begin(e, (q) => {
      const [qx, qy] = penAt(q)
      const [ox, oy] = [qx - x, qy - y]
      if (Math.hypot(ox, oy) < 0.006) return
      write(next.map((v, i) => (i === next.length - 1 ? { ...v, ox, oy, ix: -ox, iy: -oy } : v)))
    })
  }

  const corners = ([[-0.5, -0.5], [0.5, -0.5], [0.5, 0.5], [-0.5, 0.5]] as Pt[]).map(([x, y]) => m.toScreen(out(x, y)))
  const top = m.toScreen(out(0, -0.5))
  const mid = m.toScreen([b.cx, b.cy])
  const len = Math.hypot(top[0] - mid[0], top[1] - mid[1]) || 1
  const knob: Pt = [top[0] + ((top[0] - mid[0]) / len) * 22, top[1] + ((top[1] - mid[1]) / len) * 22]

  return (
    <>
      <svg
        data-tool="mask"
        className="absolute inset-0 h-full w-full touch-none overflow-visible"
        style={{ cursor: drawing ? 'crosshair' : 'default' }}
        onPointerDown={(e) => drawing && e.button === 0 && addPoint(e)}
        {...props}
      >
        {outline && !drawing && (
          <polygon
            data-mask-outline
            points={path(outline.map(m.toScreen))}
            fill="rgba(0,209,193,0.06)"
            stroke={ACCENT}
            strokeWidth="1.5"
            className="cursor-move"
            onPointerDown={(e) => {
              e.stopPropagation()
              begin(e, (p, from) => setProps(clip.id, { maskX: ((b.cx + p[0] - from[0]) / g.w) * 100, maskY: ((b.cy + p[1] - from[1]) / g.h) * 100 }, key))
            }}
          />
        )}
        {drawing && pts.length > 1 && <polyline points={path((outline ?? pts.map((p) => out(p.x - 0.5, p.y - 0.5))).map(m.toScreen))} fill="rgba(0,209,193,0.08)" stroke={ACCENT} strokeWidth="1.5" strokeDasharray="4 3" pointerEvents="none" />}
        {!pen && (
          <>
            <line x1={top[0]} y1={top[1]} x2={knob[0]} y2={knob[1]} stroke={ACCENT} strokeWidth="1.5" />
            <polygon points={path(corners)} fill="none" stroke="rgba(255,255,255,0.4)" strokeDasharray="3 3" pointerEvents="none" />
            {corners.map(([x, y], i) => (
              <Handle
                key={i}
                x={x}
                y={y}
                label="Mask size"
                cursor="nwse-resize"
                onDown={(e) =>
                  begin(e, (p, _from, ev) => {
                    // From the centre; Shift keeps the proportions.
                    const [u, v] = into(p)
                    let w = Math.abs(u) * 2 * b.w
                    let h = Math.abs(v) * 2 * b.h
                    if (ev.shiftKey) {
                      const k = Math.max(w / b.w, h / b.h)
                      w = b.w * k
                      h = b.h * k
                    }
                    setProps(clip.id, { maskW: Math.min(300, Math.max(1, (w / g.w) * 100)), maskH: Math.min(300, Math.max(1, (h / g.h) * 100)) }, key)
                  })
                }
              />
            ))}
            <Handle
              x={knob[0]}
              y={knob[1]}
              round
              label="Mask rotation"
              cursor="grab"
              onDown={(e) =>
                begin(e, (p, _from, ev) => {
                  let deg = (Math.atan2(p[1] - b.cy, p[0] - b.cx) * 180) / Math.PI + 90
                  if (ev.shiftKey) deg = Math.round(deg / 15) * 15
                  setProps(clip.id, { maskRot: deg > 180 ? deg - 360 : deg }, key)
                })
              }
            />
          </>
        )}
        {pts.map((p, i) => {
          const here = m.toScreen(out(p.x - 0.5, p.y - 0.5))
          const set = (q: Partial<PenPoint>) => write(pts.map((v, j) => (j === i ? { ...v, ...q } : v)))
          return (
            <g key={i}>
              {!drawing &&
                active === i &&
                (['i', 'o'] as const).map((side) => {
                  const [hx, hy] = side === 'i' ? [p.ix, p.iy] : [p.ox, p.oy]
                  if (!hx && !hy) return null
                  const q = m.toScreen(out(p.x + hx - 0.5, p.y + hy - 0.5))
                  return (
                    <g key={side}>
                      <line x1={here[0]} y1={here[1]} x2={q[0]} y2={q[1]} stroke="#fff" strokeWidth="1" pointerEvents="none" />
                      <Handle
                        x={q[0]}
                        y={q[1]}
                        round
                        fill={ACCENT}
                        label="Curve handle (Alt: one side only)"
                        onDown={(e) =>
                          begin(e, (pp, _from, ev) => {
                            const [x, y] = penAt(pp)
                            const [dx, dy] = [x - p.x, y - p.y]
                            const both = !ev.altKey
                            set(side === 'i' ? { ix: dx, iy: dy, ...(both ? { ox: -dx, oy: -dy } : {}) } : { ox: dx, oy: dy, ...(both ? { ix: -dx, iy: -dy } : {}) })
                          })
                        }
                      />
                    </g>
                  )
                })}
              <g
                onDoubleClick={() => {
                  if (drawing) return
                  // Corner ↔ smooth: a smooth point's handles run along the line between its neighbours.
                  if (p.ix || p.iy || p.ox || p.oy) return set({ ix: 0, iy: 0, ox: 0, oy: 0 })
                  const a = pts[(i + pts.length - 1) % pts.length]
                  const c = pts[(i + 1) % pts.length]
                  const [dx, dy] = [(c.x - a.x) / 6, (c.y - a.y) / 6]
                  set({ ix: -dx, iy: -dy, ox: dx, oy: dy })
                }}
                style={{ pointerEvents: drawing ? 'none' : undefined }}
              >
                <Handle
                  x={here[0]}
                  y={here[1]}
                  fill={drawing && i === 0 && pts.length > 2 ? '#F5B83D' : active === i ? ACCENT : '#fff'}
                  label="Pen point (double-click: curve or corner, Delete: remove)"
                  onDown={(e) => {
                    setActive(i)
                    begin(e, (pp) => {
                      const [x, y] = penAt(pp)
                      set({ x, y })
                    })
                  }}
                />
              </g>
            </g>
          )
        })}
      </svg>
      <PenKeys active={drawing ? pts.length - 1 : active} count={pts.length} min={drawing ? 0 : 3} remove={(i) => (write(pts.filter((_, j) => j !== i)), setActive(-1))} />
      <ToolBar
        label="Mask"
        hint={drawing ? (pts.length < 3 ? 'Click to add points, drag for curves' : 'Click the first point to close the shape') : pen ? 'Drag points; double-click one for curves' : 'Drag to move, corners to resize'}
      >
        <BarButton primary onClick={() => setTool(drawing && pts.length > 2 ? { ...tool, drawing: undefined } : null)}>
          {drawing && pts.length > 2 ? 'Close Shape' : 'Done'}
        </BarButton>
      </ToolBar>
    </>
  )
}

/** Delete removes the chosen pen point instead of the clip. */
function PenKeys({ active, count, min, remove }: { active: number; count: number; min: number; remove: (i: number) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || active < 0 || active >= count) return
      if (e.target instanceof HTMLElement && ['INPUT', 'TEXTAREA'].includes(e.target.tagName)) return
      e.preventDefault()
      e.stopPropagation()
      if (count > min) remove(active)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  })
  return null
}

function KeyPicker({ clip, at, k }: Pick<ToolProps, 'clip' | 'at'> & { k: number }) {
  const setTool = useEditor((s) => s.setPlayerTool)
  const [hover, setHover] = useState<{ p: Pt; color: string } | null>(null)
  const last = useRef(0)
  const read = (e: RPointerEvent) => {
    const p = at(e)
    return { p, color: colorAt(clip.id, p[0] / k, p[1] / k) }
  }
  return (
    <>
      <div
        data-tool="key"
        className="absolute inset-0 cursor-crosshair touch-none"
        onPointerMove={(e) => {
          if (e.timeStamp - last.current < 60) return
          last.current = e.timeStamp
          const r = read(e)
          setHover(r.color ? { p: r.p, color: r.color } : null)
        }}
        onPointerLeave={() => setHover(null)}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          const { color } = read(e)
          if (color) useEditor.getState().setClipProps(clip.id, { keyColor: color, chromaKey: true })
          setTool(null)
        }}
      >
        {hover && <span className="pointer-events-none absolute h-9 w-9 rounded-full border-2 border-white shadow-lg" style={{ left: hover.p[0] + 14, top: hover.p[1] + 14, background: hover.color }} />}
      </div>
      <ToolBar label="Key color" hint="Click the screen color">
        <BarButton onClick={() => setTool(null)}>Cancel</BarButton>
      </ToolBar>
    </>
  )
}

/** Clicking (or brushing) on the object to cut out. The mask shown is the real one for this frame. */
function CutTool({ clip, g, m, at, tool }: ToolProps & { tool: Extract<PlayerTool, { kind: 'cut' }> }) {
  const setTool = useEditor((s) => s.setPlayerTool)
  const ready = useModels((s) => s.installed?.object)
  const [mask, setMask] = useState<{ url: string; key: string } | null>(null)
  const [error, setError] = useState('')
  const stroke = useRef<Pt[] | null>(null)
  const [live, setLive] = useState<Pt[]>([])
  const key = JSON.stringify(tool.points)
  const mediaId = clip.mediaId!
  const any = tool.points.some((p) => p.keep)

  useEffect(() => {
    if (!ready || !any) {
      setMask(null)
      return
    }
    let current = true
    window.filmflora.ai.mask(mediaId, tool.at, JSON.parse(key)).then(
      (r) => {
        if (!current) return
        const c = document.createElement('canvas')
        c.width = r.w
        c.height = r.h
        const img = new ImageData(r.w, r.h)
        for (let i = 0; i < r.data.length; i++) img.data.set([0, 209, 193, r.data[i] >= 128 ? 130 : 0], i * 4)
        c.getContext('2d')!.putImageData(img, 0, 0)
        setMask({ url: c.toDataURL(), key })
        setError('')
      },
      (err: Error) => current && setError(ipcMessage(err))
    )
    return () => {
      current = false
    }
  }, [key, any, ready, mediaId, tool.at])

  const frac = ([x, y]: Pt) => ({ x: Math.min(1, Math.max(0, x / g.w + 0.5)), y: Math.min(1, Math.max(0, y / g.h + 0.5)) })
  const finish = () => {
    const pts = stroke.current
    stroke.current = null
    setLive([])
    if (!pts) return
    // A click is one point; a brush stroke becomes a few points along it.
    const len = pts.slice(1).reduce((s, p, i) => s + Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]), 0)
    const n = Math.min(5, 1 + Math.floor(len / (g.w * 0.05)))
    const chosen = Array.from({ length: n }, (_, i) => pts[n === 1 ? 0 : Math.round((i / (n - 1)) * (pts.length - 1))])
    setTool({ ...tool, points: [...tool.points, ...chosen.map((p) => ({ ...frac(p), keep: tool.keep }))].slice(-40) })
  }
  const [a, b, c] = [m.toScreen([-g.w / 2, -g.h / 2]), m.toScreen([g.w / 2, -g.h / 2]), m.toScreen([-g.w / 2, g.h / 2])]
  const busy = !!ready && any && mask?.key !== key && !error
  const hint = !ready
    ? 'Download the model in the Inspector first'
    : error || (busy ? 'Looking at the picture…' : tool.points.length === 0 ? 'Click or brush over the object' : tool.keep ? 'Click parts that are missing' : 'Click parts that don’t belong')
  return (
    <>
      <svg
        data-tool="cut"
        data-ready={!busy && !!mask}
        className="absolute inset-0 h-full w-full touch-none overflow-visible"
        style={{ cursor: ready ? 'crosshair' : 'default' }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !ready) return
          e.currentTarget.setPointerCapture(e.pointerId)
          stroke.current = [m.toPicture(at(e))]
        }}
        onPointerMove={(e) => {
          if (!stroke.current) return
          stroke.current = [...stroke.current, m.toPicture(at(e))]
          setLive(stroke.current)
        }}
        onPointerUp={finish}
        onPointerCancel={finish}
      >
        <rect width="100%" height="100%" fill="transparent" />
        {mask && <image href={mask.url} width="1" height="1" preserveAspectRatio="none" transform={`matrix(${b[0] - a[0]} ${b[1] - a[1]} ${c[0] - a[0]} ${c[1] - a[1]} ${a[0]} ${a[1]})`} pointerEvents="none" />}
        {live.length > 1 && <polyline points={path(live.map(m.toScreen))} fill="none" stroke={tool.keep ? ACCENT : '#FF5A5A'} strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" opacity="0.6" pointerEvents="none" />}
        {tool.points.map((p, i) => {
          const [x, y] = m.toScreen([(p.x - 0.5) * g.w, (p.y - 0.5) * g.h])
          return (
            <g key={i} pointerEvents="none">
              <circle cx={x} cy={y} r="6" fill={p.keep ? ACCENT : '#FF5A5A'} stroke="#fff" strokeWidth="1.5" />
              <path d={p.keep ? `M${x - 3} ${y}h6M${x} ${y - 3}v6` : `M${x - 3} ${y}h6`} stroke="#fff" strokeWidth="1.5" />
            </g>
          )
        })}
      </svg>
      <ToolBar label="Smart Cutout" hint={hint}>
        <BarButton aria-pressed={tool.keep} onClick={() => setTool({ ...tool, keep: true })}>
          <span className={tool.keep ? 'text-accent' : ''}>＋ Object</span>
        </BarButton>
        <BarButton aria-pressed={!tool.keep} onClick={() => setTool({ ...tool, keep: false })}>
          <span className={tool.keep ? '' : 'text-danger'}>− Background</span>
        </BarButton>
        <BarButton disabled={tool.points.length === 0} onClick={() => setTool({ ...tool, points: tool.points.slice(0, -1) })}>
          Undo
        </BarButton>
        <BarButton onClick={() => setTool(null)}>Cancel</BarButton>
        <BarButton primary disabled={!mask || busy} onClick={applyCutout}>
          Cut Out
        </BarButton>
      </ToolBar>
    </>
  )
}

/** In the player's title row, so it never covers the part of the picture being worked on. */
function ToolBar({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  const slot = document.getElementById(TOOL_SLOT)
  return (
    slot &&
    createPortal(
      <div role="toolbar" aria-label={label} className="flex min-w-0 items-center gap-1.5 whitespace-nowrap">
        <span className="truncate pr-1 text-[11px] text-accent">{hint}</span>
        {children}
      </div>,
      slot
    )
  )
}
function BarButton({ primary, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
  return <button type="button" className={primary ? 'h-6 shrink-0 rounded bg-accent px-3 text-[11px] font-semibold text-black hover:brightness-110 disabled:opacity-40' : 'h-6 shrink-0 rounded px-2 text-[11px] text-fg-muted hover:bg-hover hover:text-fg'} {...rest} />
}

/** Dashed box around the tracked object of the selected clip. */
function TrackedBox({ width }: { width: number }) {
  const seq = useEditor((s) => s.sequence)
  const t = useEditor((s) => s.playhead)
  const selected = useEditor((s) => s.selectedClipIds)
  const media = useEditor((s) => s.media)
  const playing = useEditor((s) => s.playing)
  const clip = seq.clips.find((c) => c.track && selected.includes(c.id) && t >= c.start && t < c.start + c.duration)
  const asset = clip && media.find((m) => m.id === clip.mediaId)
  if (!clip || !asset || playing) return null
  setMediaLibrary(media)
  const k = width / seq.resolution.width
  const p = spotInFrame(clip, asset, seq, t)
  return (
    <svg className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" data-testid="tracked-object">
      <rect x={(-p.w / 2) * k} y={(-p.h / 2) * k} width={p.w * k} height={p.h * k} transform={`translate(${p.x * k} ${p.y * k}) rotate(${(p.rot * 180) / Math.PI})`} fill="none" stroke="#F5B83D" strokeWidth="1.5" strokeDasharray="5 4" />
    </svg>
  )
}

export function PlayerTools({ width, height }: { width: number; height: number }) {
  const tool = useEditor((s) => s.playerTool)
  const sequence = useEditor((s) => s.sequence)
  const playhead = useEditor((s) => s.playhead)
  const media = useEditor((s) => s.media)
  const selected = useEditor((s) => s.selectedClipIds)
  const ref = useRef<HTMLDivElement>(null)
  const gone = !!tool && !selected.includes(tool.clipId)
  useEffect(() => {
    if (gone) useEditor.getState().setPlayerTool(null)
  }, [gone])
  // Escape leaves the tool (before it would clear the selection).
  useEffect(() => {
    if (!tool) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      useEditor.getState().setPlayerTool(null)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [tool])

  if (!tool) return <TrackedBox width={width} />
  setMediaLibrary(media)
  const clip = visibleClipsAt(sequence, playhead).find((c) => c.id === tool.clipId)
  if (!clip) return null
  const k = width / sequence.resolution.width
  const g = clipGeometry(clip, sequence, true)
  const at = (e: { clientX: number; clientY: number }): Pt => {
    const r = ref.current!.getBoundingClientRect()
    return [e.clientX - r.left, e.clientY - r.top]
  }
  const common = { clip, g, m: mapper(g, k), at }
  return (
    <div ref={ref} className="absolute inset-0" style={{ width, height }}>
      {tool.kind === 'track' && <TrackBox {...common} tool={tool} />}
      {tool.kind === 'mask' && getStr(clip, 'maskShape') !== 'none' && <MaskEditor {...common} tool={tool} />}
      {tool.kind === 'cut' && <CutTool {...common} tool={tool} />}
      {tool.kind === 'key' && <KeyPicker clip={clip} at={at} k={k} />}
    </div>
  )
}
