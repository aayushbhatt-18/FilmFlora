import { useRef, useState } from 'react'
import { Columns2, FolderOpen, X } from 'lucide-react'
import type { Clip } from '@shared/project'
import { CURVES, curveFn, formatCurve, HSL_BANDS, hslKey, IDENTITY_CURVE, parseCurve, WHEEL_LABELS, WHEELS, type CurveKey, type CurvePoint, type HslBand, type Wheel } from '@engine/colorPro'
import { BUILT_IN_LUTS } from '@engine/looks/library'
import { getStr, type PropKey } from '@engine/properties'
import { propAt } from '@engine/keyframes'
import { useEditor } from '@renderer/store/editorStore'
import { Button, FieldRow, IconButton, Section, SelectField, Switch } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'
import { fitMatch, referenceFromFile, referenceFromPlayer, type ColorReference } from '@renderer/lib/colorMatch'
import { clipLocal, Prop, useResetter } from './Prop'

// ------------------------------------------------------------ wheels

const DISC = 72

/** One lift/gamma/gain wheel: drag the puck for colour, the slider for level. Double-click resets the colour. */
function WheelControl({ clip, wheel }: { clip: Clip; wheel: Wheel }) {
  const [kx, ky, kl] = (['X', 'Y', 'L'] as const).map((a) => `${wheel}${a}` as PropKey)
  const x = useEditor((s) => propAt(clip, kx, clipLocal(s, clip)))
  const y = useEditor((s) => propAt(clip, ky, clipLocal(s, clip)))
  const setClipProps = useEditor((s) => s.setClipProps)
  const label = WHEEL_LABELS[wheel]
  const set = (nx: number, ny: number) => {
    const len = Math.hypot(nx, ny)
    const k = len > 100 ? 100 / len : 1
    setClipProps(clip.id, { [kx]: Math.round(nx * k), [ky]: Math.round(ny * k) }, `wheel:${clip.id}:${wheel}`)
  }
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    set(((e.clientX - r.left) / r.width - 0.5) * 200, (0.5 - (e.clientY - r.top) / r.height) * 200)
  }
  return (
    <div className="flex flex-col items-center gap-1">
      <span className="text-[11px] text-fg-muted">{label}</span>
      <div
        role="slider"
        aria-label={`${label} color`}
        aria-valuetext={`${Math.round(x)}, ${Math.round(y)}`}
        aria-valuenow={Math.round(Math.hypot(x, y))}
        tabIndex={0}
        data-wheel={wheel}
        className="relative cursor-crosshair rounded-full border border-line outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        // Hue angles as in colorPro: red right, green upper left, blue lower left.
        style={{ width: DISC, height: DISC, background: 'radial-gradient(circle, #3a3b41 0%, rgb(58 59 65 / 0.55) 45%, transparent 75%), conic-gradient(from 90deg, #f44, #f4f, #44f, #4ff, #4f4, #ff4, #f44)' }}
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          drag(e)
        }}
        onPointerMove={(e) => e.buttons === 1 && drag(e)}
        onDoubleClick={() => set(0, 0)}
        onKeyDown={(e) => {
          const d = { ArrowLeft: [-2, 0], ArrowRight: [2, 0], ArrowUp: [0, 2], ArrowDown: [0, -2] }[e.key]
          if (!d) return
          e.preventDefault()
          e.stopPropagation()
          set(x + d[0], y + d[1])
        }}
      >
        <span className="pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow" style={{ left: `${50 + x / 2}%`, top: `${50 - y / 2}%` }} />
      </div>
      <span className="sr-only">{kl}</span>
    </div>
  )
}

// ------------------------------------------------------------ curves

const CURVE_TABS: { key: CurveKey; label: string; color: string }[] = [
  { key: 'curveM', label: 'RGB', color: '#E6E7EA' },
  { key: 'curveR', label: 'Red', color: '#FF6B6B' },
  { key: 'curveG', label: 'Green', color: '#5BD68A' },
  { key: 'curveB', label: 'Blue', color: '#6AA5FF' }
]
const C = 200

function CurvesEditor({ clip }: { clip: Clip }) {
  const [tab, setTab] = useState(CURVE_TABS[0])
  const setClipProps = useEditor((s) => s.setClipProps)
  const pts = parseCurve(getStr(clip, tab.key))
  const dragging = useRef<number | null>(null)
  const commit = (next: CurvePoint[]) => setClipProps(clip.id, { [tab.key]: formatCurve(next) }, `curve:${clip.id}:${tab.key}`)
  const at = (e: React.PointerEvent<SVGSVGElement>): CurvePoint => {
    const r = e.currentTarget.getBoundingClientRect()
    return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, 1 - (e.clientY - r.top) / r.height))]
  }
  const f = curveFn(pts)
  const path = (fn: (x: number) => number) => Array.from({ length: 51 }, (_, i) => `${i ? 'L' : 'M'}${(i / 50) * C} ${(1 - fn(i / 50)) * C}`).join('')

  return (
    <div className="px-3">
      <div className="mb-2 flex gap-1" role="tablist" aria-label="Curve channel">
        {CURVE_TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={t.key === tab.key}
            onClick={() => setTab(t)}
            className={cn('h-6 grow rounded border text-[11px]', t.key === tab.key ? 'border-accent bg-accent/15' : 'border-line bg-panel-2', getStr(clip, t.key) !== IDENTITY_CURVE && 'font-semibold')}
            style={{ color: t.color }}
          >
            {t.label}
          </button>
        ))}
      </div>
      <svg
        viewBox={`-6 -6 ${C + 12} ${C + 12}`}
        data-curves={tab.key}
        aria-label={`${tab.label} curve: click to add a point, drag to move, double-click to remove`}
        className="aspect-square w-full touch-none rounded border border-line bg-panel-2"
        onPointerDown={(e) => {
          if (e.button !== 0) return
          e.currentTarget.setPointerCapture(e.pointerId)
          const [x, y] = at(e)
          let i = pts.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 0.05)
          if (i < 0) {
            if (pts.length >= 16) return
            const next = [...pts, [x, y] as CurvePoint].sort((a, b) => a[0] - b[0])
            i = next.findIndex((p) => p[0] === x && p[1] === y)
            commit(next)
          }
          dragging.current = i
        }}
        onPointerMove={(e) => {
          const i = dragging.current
          if (i === null || e.buttons !== 1) return
          const [x, y] = at(e)
          const lo = i === 0 ? 0 : pts[i - 1][0] + 0.01
          const hi = i === pts.length - 1 ? 1 : pts[i + 1][0] - 0.01
          commit(pts.map((p, j) => (j === i ? [Math.min(hi, Math.max(lo, x)), y] : p)))
        }}
        onPointerUp={() => (dragging.current = null)}
        onDoubleClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          const x = (e.clientX - r.left) / r.width
          const y = 1 - (e.clientY - r.top) / r.height
          const i = pts.findIndex((p) => Math.hypot(p[0] - x, p[1] - y) < 0.06)
          if (i > 0 && i < pts.length - 1) commit(pts.filter((_, j) => j !== i))
        }}
      >
        {[0.25, 0.5, 0.75].map((v) => (
          <g key={v} stroke="#45464d" strokeWidth="0.7">
            <line x1={v * C} x2={v * C} y1={0} y2={C} />
            <line x1={0} x2={C} y1={v * C} y2={v * C} />
          </g>
        ))}
        <line x1={0} y1={C} x2={C} y2={0} stroke="#5a5b63" strokeDasharray="4 4" />
        <path d={path(f)} fill="none" stroke={tab.color} strokeWidth="2" />
        {pts.map(([x, y], i) => (
          <circle key={i} data-curve-point={i} cx={x * C} cy={(1 - y) * C} r="4.5" fill="#1E1F22" stroke={tab.color} strokeWidth="2" className="cursor-grab" />
        ))}
      </svg>
      <p className="pt-1.5 text-[11px] leading-snug text-fg-dim">Click to add a point, drag to shape, double-click a point to remove it.</p>
    </div>
  )
}

// ------------------------------------------------------------ LUT

function LutSection({ clip }: { clip: Clip }) {
  const imported = useEditor((s) => s.importedLuts)
  const importLut = useEditor((s) => s.importLut)
  const setClipProp = useEditor((s) => s.setClipProp)
  const file = useRef<HTMLInputElement>(null)
  const reset = useResetter(clip, ['lut', 'lutAmount'])
  const id = getStr(clip, 'lut')
  const all = [...imported, ...BUILT_IN_LUTS]
  const label = (v: string) => {
    const l = all.find((x) => x.id === v)
    return l ? `${l.name}  ·  ${l.group}` : v === 'none' ? 'None' : 'Missing LUT'
  }
  return (
    <Section title="LUT" onReset={reset}>
      <FieldRow label="Look">
        <SelectField value={id || 'none'} options={['none', ...all.map((l) => l.id)]} format={label} onChange={(v) => setClipProp(clip.id, 'lut', v === 'none' ? '' : v)} className="w-full" />
        <IconButton label="Import .cube LUT" size="sm" onClick={() => file.current?.click()}>
          <FolderOpen size={13} />
        </IconButton>
        <input
          ref={file}
          type="file"
          accept=".cube"
          aria-label="LUT file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f) void importLut(f).then((lut) => lut && setClipProp(clip.id, 'lut', lut))
          }}
        />
      </FieldRow>
      {id && <Prop clip={clip} k="lutAmount" />}
    </Section>
  )
}

// ------------------------------------------------------------ Color Match

/** The chosen reference outlives selecting another clip (that is the point of it). */
let savedReference: ColorReference | null = null

function MatchSection({ clip }: { clip: Clip }) {
  const [ref, setRefState] = useState(savedReference)
  const [busy, setBusy] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const { setClipProps, pushToast } = useEditor.getState()
  const active = getStr(clip, 'match') !== ''
  const setRef = (r: ColorReference | null) => {
    savedReference = r
    setRefState(r)
  }
  const attempt = async (what: string, fn: () => Promise<void> | void) => {
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      pushToast(`${what}: ${(err as Error).message}.`, 'warning')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Section title="Color Match" onReset={useResetter(clip, ['match', 'matchAmount'])}>
      <div className="flex gap-2 px-3 pb-1">
        <div className="flex h-[54px] w-24 shrink-0 items-center justify-center overflow-hidden rounded border border-line bg-panel-2 text-center text-[10px] text-fg-dim">
          {ref ? <img src={ref.preview} alt={`Reference: ${ref.label}`} className="h-full w-full object-cover" /> : 'No reference'}
        </div>
        <div className="flex min-w-0 grow flex-col gap-1">
          <Button onClick={() => void attempt("Couldn't take the reference", () => setRef(referenceFromPlayer()))}>Use player frame</Button>
          <Button onClick={() => file.current?.click()}>Choose picture…</Button>
          <input
            ref={file}
            type="file"
            accept="image/*"
            aria-label="Reference picture"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void attempt("Couldn't open the picture", async () => setRef(await referenceFromFile(f)))
            }}
          />
        </div>
      </div>
      <div className="px-3 pb-1">
        <Button
          variant="primary"
          className="w-full"
          disabled={!ref || busy}
          onClick={() =>
            void attempt("Couldn't match the colors", async () => {
              const s = useEditor.getState()
              setClipProps(clip.id, { match: await fitMatch(clip, s.media.find((m) => m.id === clip.mediaId), ref!, s.playhead) })
            })
          }
        >
          {active ? 'Match again' : 'Match this clip'}
        </Button>
      </div>
      {active && <Prop clip={clip} k="matchAmount" />}
      {!ref && <p className="px-3 text-[11px] leading-snug text-fg-dim">Move the playhead to a frame whose colors you like, take it as the reference, then select the clip to match.</p>}
    </Section>
  )
}

// ------------------------------------------------------------ tab

export function ColorTab({ clip }: { clip: Clip }) {
  const light: PropKey[] = ['exposure', 'brightness', 'contrast', 'highlights', 'shadows', 'whites', 'blacks']
  const color: PropKey[] = ['saturation', 'vibrance', 'temperature', 'tint']
  const wheelKeys = WHEELS.flatMap((w) => (['X', 'Y', 'L'] as const).map((a) => `${w}${a}` as PropKey))
  const [band, setBand] = useState<HslBand>('Red')
  const compare = useEditor((s) => s.compare)
  const setCompare = useEditor((s) => s.setCompare)
  return (
    <>
      <FieldRow label="Before / After">
        <Columns2 size={14} className="text-fg-dim" />
        <Switch checked={compare !== null} onChange={(v) => setCompare(v ? 0.5 : null)} label="Before/after split view" />
        {compare !== null && (
          <IconButton label="Close split view" size="sm" onClick={() => setCompare(null)} className="ml-auto">
            <X size={12} />
          </IconButton>
        )}
      </FieldRow>
      <Section title="Color" onReset={useResetter(clip, color)}>
        {color.map((k) => (
          <Prop key={k} clip={clip} k={k} />
        ))}
      </Section>
      <Section title="Light" onReset={useResetter(clip, light)}>
        {light.map((k) => (
          <Prop key={k} clip={clip} k={k} />
        ))}
      </Section>
      <LutSection clip={clip} />
      <Section title="Color Wheels" onReset={useResetter(clip, wheelKeys)}>
        <div className="flex justify-around px-2 pb-1">
          {WHEELS.map((w) => (
            <WheelControl key={w} clip={clip} wheel={w} />
          ))}
        </div>
        {WHEELS.map((w) => (
          <Prop key={w} clip={clip} k={`${w}L` as PropKey} />
        ))}
      </Section>
      <Section title="Curves" onReset={useResetter(clip, [...CURVES])}>
        <CurvesEditor clip={clip} />
      </Section>
      <Section title="HSL" onReset={useResetter(clip, HSL_BANDS.flatMap((b) => (['H', 'S', 'L'] as const).map((w) => hslKey(b.id, w))))}>
        <div className="flex justify-between px-3 pb-1.5" role="radiogroup" aria-label="Color range">
          {HSL_BANDS.map((b) => (
            <button
              key={b.id}
              type="button"
              role="radio"
              aria-checked={band === b.id}
              aria-label={b.id}
              title={b.id}
              onClick={() => setBand(b.id)}
              className={cn('h-5 w-5 rounded-full border-2', band === b.id ? 'border-white' : 'border-transparent')}
              style={{ background: `hsl(${b.hue} 75% 55%)` }}
            />
          ))}
        </div>
        <Prop clip={clip} k={hslKey(band, 'H')} label="Hue" />
        <Prop clip={clip} k={hslKey(band, 'S')} label="Saturation" />
        <Prop clip={clip} k={hslKey(band, 'L')} label="Luminance" />
      </Section>
      <MatchSection clip={clip} />
      <Section title="Vignette" onReset={useResetter(clip, ['vignette'])}>
        <Prop clip={clip} k="vignette" />
      </Section>
    </>
  )
}
