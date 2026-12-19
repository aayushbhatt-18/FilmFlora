import { useState } from 'react'
import { RotateCw } from 'lucide-react'
import { panelProps, SPLIT_LAYOUTS } from '@engine/layouts'
import { applySplit, splitCandidates } from '@renderer/features/splitScreen'
import { useEditor } from '@renderer/store/editorStore'
import { Button, FieldRow, Slider, Switch } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'
import { Shell } from './Shell'

export function SplitScreenDialog() {
  const sequence = useEditor((s) => s.sequence)
  const selected = useEditor((s) => s.selectedClipIds)
  const media = useEditor((s) => s.media)
  const close = useEditor((s) => s.closeDialog)
  const clips = splitCandidates(sequence, selected)
  const layouts = SPLIT_LAYOUTS.filter((l) => l.panels.length === clips.length)
  const [chosen, setChosen] = useState('')
  const [gap, setGap] = useState(0)
  const [trim, setTrim] = useState(true)
  const [turn, setTurn] = useState(0)
  const layout = layouts.find((l) => l.id === chosen) ?? layouts[0]
  const order = clips.map((_, i) => clips[(i + turn) % clips.length])
  const { width: W, height: H } = sequence.resolution
  const k = Math.min(300 / W, 220 / H)

  return (
    <Shell
      title="Split Screen"
      width={620}
      footer={
        <>
          <span className="text-[11px] text-fg-dim">{layout ? 'The clips move above each other and start together.' : ''}</span>
          <Button className="ml-auto" onClick={close}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!layout}
            onClick={() => {
              applySplit(layout, order.map((c) => c.id), gap, trim)
              close()
            }}
          >
            Apply
          </Button>
        </>
      }
    >
      {!layout ? (
        <p className="px-6 py-10 text-center text-[12px] text-fg-muted">
          Select 2 to 6 video or image clips on the timeline (Ctrl+click adds to the selection), then open Split Screen again.
        </p>
      ) : (
        <div className="flex gap-4 p-4">
          <div className="grid w-[230px] shrink-0 grid-cols-2 gap-2 self-start" role="radiogroup" aria-label="Layout">
            {layouts.map((l) => (
              <button
                key={l.id}
                role="radio"
                aria-checked={l === layout}
                onClick={() => setChosen(l.id)}
                className={cn('flex flex-col items-center gap-1.5 rounded border p-2 text-[11px]', l === layout ? 'border-accent bg-accent/10 text-accent' : 'border-line bg-panel-2 text-fg-muted hover:text-fg')}
              >
                <svg viewBox="-1 -1 98 56" className="w-full">
                  {l.panels.map((p, i) => (
                    <rect key={i} x={p.x * 96 + 1} y={p.y * 54 + 1} width={p.w * 96 - 2} height={p.h * 54 - 2} rx="2" fill={i && l.id === '2-pip' ? '#2d2e33' : 'none'} stroke="currentColor" strokeWidth="1.5" />
                  ))}
                </svg>
                {l.name}
              </button>
            ))}
          </div>
          <div className="min-w-0 grow">
            <div className="relative mx-auto mb-3 overflow-hidden bg-black" style={{ width: W * k, height: H * k }} data-testid="split-preview">
              {layout.panels.map((p, i) => {
                const c = order[i]
                // panelProps tells where the panel's edges are once gaps are taken off.
                const r = panelProps(p, sequence.resolution, W, H, gap)
                const s = r.scale / 100
                const w = W * s * (1 - r.cropL / 50)
                const h = H * s * (1 - r.cropT / 50)
                const thumb = media.find((m) => m.id === c.mediaId)?.thumbUrl
                return (
                  <div
                    key={i}
                    className="absolute flex items-end overflow-hidden bg-cover bg-center"
                    style={{ left: (W / 2 + r.posX - w / 2) * k, top: (H / 2 + r.posY - h / 2) * k, width: w * k, height: h * k, ...(thumb ? { backgroundImage: `url("${thumb}")` } : { backgroundColor: `hsl(${c.hue} 30% 30%)` }) }}
                  >
                    <span className="m-1 truncate rounded bg-black/60 px-1 text-[10px] text-white">{c.name}</span>
                  </div>
                )
              })}
            </div>
            <FieldRow label="Gap">
              <Slider value={gap} min={0} max={60} step={1} onChange={setGap} label="Gap" />
              <span className="ml-2 w-9 shrink-0 text-right text-[11px] tabular-nums text-fg-muted">{gap} px</span>
            </FieldRow>
            <FieldRow label="Trim to Shortest">
              <Switch checked={trim} onChange={setTrim} label="Trim to Shortest" />
            </FieldRow>
            <FieldRow label="Order">
              <Button onClick={() => setTurn(turn + 1)}>
                <RotateCw size={13} /> Swap Panels
              </Button>
            </FieldRow>
          </div>
        </div>
      )}
    </Shell>
  )
}
