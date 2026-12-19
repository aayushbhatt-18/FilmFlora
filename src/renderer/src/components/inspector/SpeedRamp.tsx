import { useRef, useState } from 'react'
import type { Clip } from '@shared/project'
import { MAX_SPEED, MIN_SPEED, RAMP_PRESETS, rampFrom, rampPosition, rampSpeed, sourceAt, sourceLength } from '@engine/speed'
import { useEditor } from '@renderer/store/editorStore'
import { Button, FieldRow, NumberField, Section } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'

/** The speed curve of a clip: speed (logarithmic) over the clip's footage. */

const W = 260
const H = 130
const PAD = 8
const LO = Math.log(0.1)
const HI = Math.log(10)
const yOf = (v: number) => PAD + (1 - (Math.log(Math.min(10, Math.max(0.1, v))) - LO) / (HI - LO)) * (H - PAD * 2)
const vOf = (y: number) => Math.exp(LO + (1 - Math.min(1, Math.max(0, (y - PAD) / (H - PAD * 2)))) * (HI - LO))
const xOf = (p: number) => PAD + p * (W - PAD * 2)
const pOf = (x: number) => Math.min(1, Math.max(0, (x - PAD) / (W - PAD * 2)))
const round = (v: number) => Number(v.toFixed(2))

/** SVG path of a preset's curve in a w×h box. */
function presetPath(points: [number, number][], w: number, h: number): string {
  const ramp = points.map(([s, v]) => ({ s, v }))
  return Array.from({ length: 41 }, (_, i) => {
    const v = (Math.log(rampSpeed(ramp, i / 40)) - Math.log(0.15)) / (Math.log(8) - Math.log(0.15))
    return `${i ? 'L' : 'M'}${((i / 40) * w).toFixed(1)} ${(h - v * h).toFixed(1)}`
  }).join(' ')
}

export function SpeedRampSection({ clip }: { clip: Clip }) {
  const setRamp = useEditor((s) => s.setClipRamp)
  const seek = useEditor((s) => s.seek)
  // Position of the playhead in the footage the clip plays (0..1), or −1 outside it.
  const head = useEditor((s) => {
    const local = s.playhead - clip.start
    if (local < 0 || local > clip.duration) return -1
    const p = (sourceAt(clip, local) - clip.sourceIn) / Math.max(1e-9, sourceLength(clip))
    return clip.reversed ? 1 - p : p
  })
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<number | null>(null)
  const [chosen, setChosen] = useState(0)

  const ramp = clip.ramp
  // Points in playing order; ones trimmed away are kept but not shown.
  const points = (ramp ?? []).map((p, i) => ({ i, x: rampPosition(clip, p), v: p.v }))
  const shown = points.filter((p) => p.x > -0.001 && p.x < 1.001)
  const sel = points.find((p) => p.i === chosen) ?? shown[0]

  const start = (pts: [number, number][]) => setRamp(clip.id, rampFrom(clip, pts))
  const at = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect()
    return { p: pOf(((e.clientX - r.left) / r.width) * W), v: vOf(((e.clientY - r.top) / r.height) * H) }
  }
  const toSource = (p: number) => clip.sourceIn + (clip.reversed ? 1 - p : p) * sourceLength(clip)

  const move = (i: number, p: number, v: number) => {
    if (!ramp) return
    const gap = sourceLength(clip) * 0.004
    const s = Math.min((ramp[i + 1]?.s ?? Infinity) - gap, Math.max((ramp[i - 1]?.s ?? -Infinity) + gap, toSource(p)))
    // Sticks to normal speed, which is hard to hit by hand.
    const speed = Math.abs(Math.log(v)) < 0.06 ? 1 : round(v)
    setRamp(clip.id, ramp.map((q, k) => (k === i ? { s, v: speed } : q)))
  }
  const add = (p: number, v: number) => {
    const s = toSource(p)
    const next = [...(ramp ?? [{ s: toSource(0), v: clip.speed }, { s: toSource(1), v: clip.speed }]), { s, v: round(v) }].sort((a, b) => a.s - b.s)
    setRamp(clip.id, next)
    setChosen(next.findIndex((q) => q.s === s))
  }
  const remove = (i: number) => {
    if (!ramp || ramp.length <= 2) return
    setRamp(clip.id, ramp.filter((_, k) => k !== i))
    setChosen(0)
  }

  const curve = ramp
    ? Array.from({ length: 121 }, (_, i) => `${i ? 'L' : 'M'}${xOf(i / 120).toFixed(1)} ${yOf(rampSpeed(ramp, toSource(i / 120))).toFixed(1)}`).join(' ')
    : `M${xOf(0)} ${yOf(clip.speed)} L${xOf(1)} ${yOf(clip.speed)}`

  return (
    <Section title="Speed Ramping" onReset={() => setRamp(clip.id, null)}>
      <div className="grid grid-cols-3 gap-1.5 px-3">
        {Object.entries(RAMP_PRESETS).map(([name, pts]) => (
          <button
            key={name}
            onClick={() => start(pts)}
            className="flex h-14 flex-col items-center justify-center gap-1 rounded border border-line bg-panel-2 text-[11px] text-fg-muted hover:border-accent/70 hover:text-fg"
          >
            <svg viewBox="0 0 48 18" className="h-[18px] w-12 text-accent">
              <path d={presetPath(pts, 48, 18)} fill="none" stroke="currentColor" strokeWidth="1.6" />
            </svg>
            {name}
          </button>
        ))}
      </div>
      <div className="px-3 pt-1">
        <svg
          ref={svg}
          viewBox={`0 0 ${W} ${H}`}
          className="w-full touch-none select-none rounded border border-line bg-[#17181b]"
          role="group"
          aria-label="Speed curve"
          onDoubleClick={(e) => {
            const { p, v } = at(e)
            if (!(e.target as Element).closest('[data-point]')) add(p, v)
          }}
          onPointerMove={(e) => {
            if (drag.current === null || e.buttons !== 1) return
            const { p, v } = at(e)
            move(drag.current, p, v)
          }}
          onPointerUp={() => (drag.current = null)}
        >
          {[0.1, 0.25, 0.5, 1, 2, 4, 10].map((v) => (
            <g key={v}>
              <line x1={PAD} x2={W - PAD} y1={yOf(v)} y2={yOf(v)} stroke={v === 1 ? '#5b5c64' : '#2c2d32'} strokeWidth="1" />
              <text x={PAD + 2} y={yOf(v) - 2} fontSize="7" fill="#7d7e87">
                {v}×
              </text>
            </g>
          ))}
          {head >= 0 && <line x1={xOf(head)} x2={xOf(head)} y1={PAD} y2={H - PAD} stroke="#F5B83D" strokeWidth="1" />}
          <path d={curve} fill="none" stroke="#00D1C1" strokeWidth="1.8" strokeDasharray={ramp ? undefined : '4 3'} />
          {shown.map((p) => (
            <circle
              key={p.i}
              data-point={p.i}
              cx={xOf(p.x)}
              cy={yOf(p.v)}
              r="5"
              tabIndex={0}
              role="slider"
              aria-label={`Speed point ${p.i + 1}`}
              aria-valuenow={p.v}
              aria-valuemin={MIN_SPEED}
              aria-valuemax={MAX_SPEED}
              fill={sel?.i === p.i ? '#00D1C1' : '#fff'}
              stroke="#00D1C1"
              strokeWidth="1.5"
              className="cursor-grab outline-none"
              onPointerDown={(e) => {
                e.stopPropagation()
                ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
                drag.current = p.i
                setChosen(p.i)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Delete' || e.key === 'Backspace') remove(p.i)
                else if (e.key === 'ArrowUp') move(p.i, p.x, p.v * 1.05)
                else if (e.key === 'ArrowDown') move(p.i, p.x, p.v / 1.05)
                else return
                e.preventDefault()
                e.stopPropagation()
              }}
            />
          ))}
        </svg>
      </div>
      <FieldRow label="Point">
        <div className="flex items-center gap-1.5">
          <NumberField value={sel ? round(sel.v) : 1} min={MIN_SPEED} max={MAX_SPEED} step={0.05} unit="×" onChange={(v) => sel && move(sel.i, sel.x, v)} label="Point speed" />
          <Button onClick={() => add(head >= 0 ? head : 0.5, ramp ? rampSpeed(ramp, toSource(head >= 0 ? head : 0.5)) : clip.speed)}>Add</Button>
          <Button disabled={!sel || !ramp || ramp.length <= 2} onClick={() => sel && remove(sel.i)}>
            Delete
          </Button>
        </div>
      </FieldRow>
      <p className={cn('px-3 pb-1 text-[11px] leading-snug text-fg-dim')}>
        Double-click the curve to add a point.{' '}
        {sel && ramp && (
          <button
            className="text-accent hover:underline"
            onClick={() => {
              const s = useEditor.getState()
              // The timeline moment at which this point's footage plays.
              const steps = Math.max(1, Math.round(clip.duration * s.sequence.fps))
              const target = ramp[sel.i].s
              let best = 0
              for (let i = 0; i <= steps; i++) if (Math.abs(sourceAt(clip, (i / steps) * clip.duration) - target) < Math.abs(sourceAt(clip, (best / steps) * clip.duration) - target)) best = i
              seek(clip.start + (best / steps) * clip.duration)
            }}
          >
            Go to the selected point
          </button>
        )}
      </p>
    </Section>
  )
}
