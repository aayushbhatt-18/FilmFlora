import { useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Trash, X } from 'lucide-react'
import type { Clip, Easing, Keyframe } from '@shared/project'
import { EASING_CURVES, EASING_LABELS, EASINGS, KEYFRAME_EPS } from '@engine/keyframes'
import { effectOrFilter } from '@engine/effects/registry'
import { specOf as anySpec, type NumberPropSpec } from '@engine/properties'
import { formatTimecode } from '@engine/timecode'
import { useEditor } from '@renderer/store/editorStore'
import { FieldRow, IconButton, NumberField, Section, SelectField, Tip } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'
import { clipLocal } from './Prop'

/**
 * The Animation tab's keyframe editor:
 *  - one lane per animated property, spanning the clip, with a diamond per keyframe;
 *  - click a diamond to select it and move the playhead there, drag it to retime it
 *    (frame-snapped), Delete to remove it, ←/→ to nudge it a frame;
 *  - the selected keyframe's time, value, interpolation and (for smooth easings)
 *    a draggable cubic-bezier curve.
 */

const LANE_H = 22

interface Selection {
  key: string
  id: string
}

const specOf = (key: string): NumberPropSpec | undefined => {
  const s = anySpec(key)
  return s?.type === 'number' ? s : undefined
}
const labelOf = (key: string) => {
  const label = specOf(key)?.label ?? key
  // Effect parameters are named after their effect: several can have an "Amount".
  return key.startsWith('fx.') ? `${effectOrFilter(key.split('.')[1])?.name ?? 'Effect'}: ${label}` : label
}

/** The playhead line across a lane; its own component so only it re-renders during playback. */
function LanePlayhead({ clip }: { clip: Clip }) {
  const pct = useEditor((s) => (clip.duration > 0 ? (clipLocal(s, clip) / clip.duration) * 100 : 0))
  const inside = useEditor((s) => s.playhead >= clip.start && s.playhead <= clip.start + clip.duration)
  if (!inside) return null
  return <span className="pointer-events-none absolute bottom-0 top-0 w-px bg-danger" style={{ left: `${pct}%` }} />
}

function Lane({ clip, k, kfs, selection, onSelect }: { clip: Clip; k: string; kfs: Keyframe[]; selection: Selection | null; onSelect: (s: Selection | null) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const seek = useEditor((s) => s.seek)
  const moveKeyframe = useEditor((s) => s.moveKeyframe)
  const fps = useEditor((s) => s.sequence.fps)
  const drag = useRef<{ id: string } | null>(null)
  const timeAt = (clientX: number) => {
    const r = ref.current!.getBoundingClientRect()
    return Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * clip.duration
  }
  // The last frame of the clip is the latest time the playhead can show it.
  const seekLocal = (t: number) => seek(clip.start + Math.min(t, clip.duration - 1 / fps))

  return (
    <div
      ref={ref}
      className="relative h-[22px] grow cursor-pointer rounded bg-panel-2"
      style={{ height: LANE_H }}
      data-lane={k}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        onSelect(null)
        seekLocal(timeAt(e.clientX))
      }}
    >
      <span className="absolute inset-x-0 top-1/2 h-px bg-line" />
      {kfs.map((kf) => {
        if (kf.t < -KEYFRAME_EPS || kf.t > clip.duration + KEYFRAME_EPS) return null
        const sel = selection?.key === k && selection.id === kf.id
        return (
          <Tip key={kf.id} label={`${formatTimecode(kf.t, fps)} · ${EASING_LABELS[kf.easing]}`}>
            <button
              type="button"
              aria-label={`${labelOf(k)} keyframe at ${formatTimecode(kf.t, fps)}`}
              aria-pressed={sel}
              data-kf={kf.id}
              className={cn(
                'absolute top-1/2 h-[11px] w-[11px] -translate-x-1/2 -translate-y-1/2 rotate-45 border outline-none',
                kf.easing === 'hold' ? 'rounded-none' : 'rounded-[2px]',
                sel ? 'border-white bg-accent' : 'border-black/40 bg-fg hover:bg-accent focus-visible:bg-accent'
              )}
              style={{ left: `${(kf.t / clip.duration) * 100}%` }}
              onPointerDown={(e) => {
                if (e.button !== 0) return
                e.stopPropagation()
                onSelect({ key: k, id: kf.id })
                seekLocal(kf.t)
                drag.current = { id: kf.id }
                e.currentTarget.setPointerCapture(e.pointerId)
              }}
              onPointerMove={(e) => {
                if (!drag.current) return
                if (e.buttons === 0) {
                  drag.current = null
                  return
                }
                const t = Math.round(timeAt(e.clientX) * fps) / fps
                moveKeyframe(clip.id, k, kf.id, t)
                seekLocal(t)
              }}
              onPointerUp={() => (drag.current = null)}
              onLostPointerCapture={() => (drag.current = null)}
            />
          </Tip>
        )
      })}
      <LanePlayhead clip={clip} />
    </div>
  )
}

/**
 * Cubic-bezier editor: the curve from (0,0) to (1,1) with its two control
 * handles. Dragging a handle switches the keyframe to a custom bezier.
 */
export function CurveEditor({ curve, onChange }: { curve: [number, number, number, number]; onChange: (c: [number, number, number, number]) => void }) {
  const W = 168
  const H = 120
  const PAD = 14
  // y spans −0.25..1.25 so overshooting curves stay visible.
  const toX = (x: number) => PAD + x * (W - PAD * 2)
  const toY = (y: number) => H - PAD - ((y + 0.25) / 1.5) * (H - PAD * 2)
  const fromPx = (px: number, py: number): [number, number] => [
    Math.min(1, Math.max(0, (px - PAD) / (W - PAD * 2))),
    Math.min(1.25, Math.max(-0.25, ((H - PAD - py) / (H - PAD * 2)) * 1.5 - 0.25))
  ]
  const svgRef = useRef<SVGSVGElement>(null)
  const drag = useRef<0 | 1 | null>(null)
  const [x1, y1, x2, y2] = curve
  const round = (v: number) => Math.round(v * 100) / 100
  const move = (e: React.PointerEvent) => {
    if (drag.current === null) return
    const r = svgRef.current!.getBoundingClientRect()
    const [x, y] = fromPx(((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H)
    onChange(drag.current === 0 ? [round(x), round(y), x2, y2] : [x1, y1, round(x), round(y)])
  }
  const handle = (i: 0 | 1, x: number, y: number, ax: number, ay: number) => (
    <g>
      <line x1={toX(ax)} y1={toY(ay)} x2={toX(x)} y2={toY(y)} stroke="#00D1C1" strokeWidth="1" />
      <circle
        cx={toX(x)}
        cy={toY(y)}
        r="5"
        fill="#fff"
        stroke="#00D1C1"
        strokeWidth="1.5"
        className="cursor-grab"
        data-curve-handle={i}
        onPointerDown={(e) => {
          drag.current = i
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={move}
        onPointerUp={() => (drag.current = null)}
        onLostPointerCapture={() => (drag.current = null)}
      />
    </g>
  )
  return (
    <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="shrink-0 rounded bg-panel-2" aria-label="Easing curve" data-curve={curve.join(',')}>
      <rect x={toX(0)} y={toY(1)} width={toX(1) - toX(0)} height={toY(0) - toY(1)} fill="none" stroke="rgba(255,255,255,0.08)" />
      <path d={`M${toX(0)} ${toY(0)} C${toX(x1)} ${toY(y1)} ${toX(x2)} ${toY(y2)} ${toX(1)} ${toY(1)}`} fill="none" stroke="#e6e6e6" strokeWidth="2" />
      {handle(0, x1, y1, 0, 0)}
      {handle(1, x2, y2, 1, 1)}
    </svg>
  )
}

function SelectedKeyframe({ clip, sel, onClear }: { clip: Clip; sel: Selection; onClear: () => void }) {
  const fps = useEditor((s) => s.sequence.fps)
  const updateKeyframe = useEditor((s) => s.updateKeyframe)
  const moveKeyframe = useEditor((s) => s.moveKeyframe)
  const deleteKeyframe = useEditor((s) => s.deleteKeyframe)
  const kf = clip.keyframes[sel.key]?.find((k) => k.id === sel.id)
  const spec = specOf(sel.key)
  if (!kf || !spec) return null
  const curve: [number, number, number, number] = kf.easing === 'bezier' && kf.bezier ? kf.bezier : kf.easing === 'hold' ? [0, 0, 1, 1] : EASING_CURVES[kf.easing]
  return (
    <div className="mx-3 mt-2 flex flex-col gap-1 rounded border border-line bg-panel/60 py-2" data-selected-keyframe={sel.id}>
      <div className="flex items-center gap-2 px-3 pb-1">
        <span className="h-2 w-2 rotate-45 bg-accent" />
        <span className="grow truncate text-[12px] font-medium">{spec.label} keyframe</span>
        <IconButton label="Delete keyframe" shortcut="Del" size="sm" onClick={() => (deleteKeyframe(clip.id, sel.key, sel.id), onClear())}>
          <Trash size={12} />
        </IconButton>
      </div>
      <FieldRow label="Time">
        <NumberField value={Math.round(kf.t * fps)} min={0} max={Math.round(clip.duration * fps)} step={1} unit="f" onChange={(f) => moveKeyframe(clip.id, sel.key, sel.id, f / fps)} label="Keyframe frame" />
        <span className="font-mono text-[11px] text-fg-dim">{formatTimecode(kf.t, fps)}</span>
      </FieldRow>
      <FieldRow label="Value">
        <NumberField value={kf.v} min={spec.min} max={spec.max} step={spec.step} unit={spec.unit} onChange={(v) => updateKeyframe(clip.id, sel.key, sel.id, { v })} label="Keyframe value" />
      </FieldRow>
      <FieldRow label="Interpolation">
        <SelectField
          value={kf.easing}
          options={EASINGS}
          format={(v) => EASING_LABELS[v as Easing]}
          onChange={(v) => updateKeyframe(clip.id, sel.key, sel.id, { easing: v as Easing, ...(v === 'bezier' ? { bezier: [...curve] } : {}) })}
          className="w-full"
        />
      </FieldRow>
      {kf.easing !== 'hold' && (
        <div className="flex items-start gap-2 px-3 pt-1">
          <CurveEditor curve={curve} onChange={(c) => updateKeyframe(clip.id, sel.key, sel.id, { easing: 'bezier', bezier: c }, `kfcurve:${sel.id}`)} />
          <p className="text-[11px] leading-snug text-fg-dim">How the value travels to the next keyframe. Drag a handle for a custom curve.</p>
        </div>
      )}
    </div>
  )
}

export function KeyframeEditor({ clip }: { clip: Clip }) {
  const [selection, setSelection] = useState<Selection | null>(null)
  const clearKeyframes = useEditor((s) => s.clearKeyframes)
  const jumpToKeyframe = useEditor((s) => s.jumpToKeyframe)
  const deleteKeyframe = useEditor((s) => s.deleteKeyframe)
  const moveKeyframe = useEditor((s) => s.moveKeyframe)
  const fps = useEditor((s) => s.sequence.fps)
  const animated = Object.entries(clip.keyframes).filter(([, k]) => k.length > 0)
  const sel = selection && clip.keyframes[selection.key]?.some((k) => k.id === selection.id) ? selection : null
  const count = animated.reduce((n, [, k]) => n + k.length, 0)

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!sel) return
    const kf = clip.keyframes[sel.key]?.find((k) => k.id === sel.id)
    if (!kf) return
    if (e.key === 'Delete' || e.key === 'Backspace') {
      deleteKeyframe(clip.id, sel.key, sel.id)
      setSelection(null)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      moveKeyframe(clip.id, sel.key, sel.id, kf.t + (e.key === 'ArrowLeft' ? -1 : 1) / fps)
    } else return
    // Keep the timeline shortcuts (Delete clip, frame step) from also firing.
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <Section
      title="Keyframes"
      actions={
        <span className="flex items-center">
          <IconButton label="Previous keyframe" size="sm" onClick={() => jumpToKeyframe(clip.id, -1)} disabled={count === 0}>
            <ChevronLeft size={13} />
          </IconButton>
          <IconButton label="Next keyframe" size="sm" onClick={() => jumpToKeyframe(clip.id, 1)} disabled={count === 0}>
            <ChevronRight size={13} />
          </IconButton>
        </span>
      }
    >
      {animated.length === 0 ? (
        <p className="px-3 pb-1 text-[11px] leading-snug text-fg-dim">
          Click the ◇ next to any property (Video, Color, Audio tabs) to add a keyframe at the playhead. Move the playhead and change the value to add the next one.
        </p>
      ) : (
        <div className="flex flex-col gap-1 px-3" onKeyDown={onKeyDown}>
          {animated.map(([k, kfs]) => (
            <div key={k} className="flex items-center gap-2">
              <span className="w-[84px] shrink-0 truncate text-[11px] text-fg-muted" title={labelOf(k)}>
                {labelOf(k)}
              </span>
              <Lane clip={clip} k={k} kfs={kfs} selection={sel} onSelect={setSelection} />
              <IconButton
                label={`Remove ${labelOf(k)} animation`}
                size="sm"
                onClick={() => {
                  clearKeyframes(clip.id, k)
                  if (sel?.key === k) setSelection(null)
                }}
              >
                <X size={12} />
              </IconButton>
            </div>
          ))}
        </div>
      )}
      {sel && <SelectedKeyframe clip={clip} sel={sel} onClear={() => setSelection(null)} />}
    </Section>
  )
}
