import { useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Crop, ZoomIn, ZoomOut } from 'lucide-react'
import type { Clip, Easing } from '@shared/project'
import { EASING_LABELS, isKeyframed } from '@engine/keyframes'
import { useEditor, type PanZoomFrame } from '@renderer/store/editorStore'
import { Button, FieldRow, Section, SelectField, Slider } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'
import { Prop, useResetter } from './Prop'

const CROP_KEYS = ['cropL', 'cropT', 'cropR', 'cropB'] as const

export function CropSection({ clip }: { clip: Clip }) {
  const startCrop = useEditor((s) => s.startCrop)
  const endCrop = useEditor((s) => s.endCrop)
  const cropping = useEditor((s) => s.cropClipId === clip.id)
  return (
    <Section title="Crop" onReset={useResetter(clip, [...CROP_KEYS])}>
      {CROP_KEYS.map((k) => (
        <Prop key={k} clip={clip} k={k} />
      ))}
      <div className="px-3 pt-1">
        <Button variant={cropping ? 'primary' : 'secondary'} className="w-full" onClick={cropping ? endCrop : startCrop}>
          <Crop size={14} />
          {cropping ? 'Done Cropping' : 'Crop in Player'}
        </Button>
      </div>
    </Section>
  )
}

type Move = 'zoom-in' | 'zoom-out' | 'left' | 'right' | 'up' | 'down'
const MOVES: { id: Move; label: string; icon: typeof ZoomIn }[] = [
  { id: 'zoom-in', label: 'Zoom In', icon: ZoomIn },
  { id: 'zoom-out', label: 'Zoom Out', icon: ZoomOut },
  { id: 'left', label: 'Pan Left', icon: ArrowLeft },
  { id: 'right', label: 'Pan Right', icon: ArrowRight },
  { id: 'up', label: 'Pan Up', icon: ArrowUp },
  { id: 'down', label: 'Pan Down', icon: ArrowDown }
]

/**
 * Start and end transforms of a Pan & Zoom move. `amount` (0.05..0.5) is how
 * much the picture is enlarged; pans travel the full extra width/height so
 * the frame stays covered the whole time. "Pan Left" moves the view left,
 * so the picture slides right.
 */
export function panZoomFrames(move: Move, amount: number, width: number, height: number): [PanZoomFrame, PanZoomFrame] {
  const big = Math.round(100 * (1 + amount) * 10) / 10
  const dx = Math.round((width * amount) / 2)
  const dy = Math.round((height * amount) / 2)
  switch (move) {
    case 'zoom-in':
      return [
        { scale: 100, posX: 0, posY: 0 },
        { scale: big, posX: 0, posY: 0 }
      ]
    case 'zoom-out':
      return [
        { scale: big, posX: 0, posY: 0 },
        { scale: 100, posX: 0, posY: 0 }
      ]
    case 'left':
      return [
        { scale: big, posX: -dx, posY: 0 },
        { scale: big, posX: dx, posY: 0 }
      ]
    case 'right':
      return [
        { scale: big, posX: dx, posY: 0 },
        { scale: big, posX: -dx, posY: 0 }
      ]
    case 'up':
      return [
        { scale: big, posX: 0, posY: -dy },
        { scale: big, posX: 0, posY: dy }
      ]
    case 'down':
      return [
        { scale: big, posX: 0, posY: dy },
        { scale: big, posX: 0, posY: -dy }
      ]
  }
}

/** Pan & Zoom (Ken Burns): writes scale and position keyframes from the clip's start to its end. */
export function PanZoomSection({ clip }: { clip: Clip }) {
  const applyPanZoom = useEditor((s) => s.applyPanZoom)
  const resetClipProps = useEditor((s) => s.resetClipProps)
  const resolution = useEditor((s) => s.sequence.resolution)
  const [move, setMove] = useState<Move>('zoom-in')
  const [amount, setAmount] = useState(20)
  const [easing, setEasing] = useState<Easing>('easeInOut')
  const active = isKeyframed(clip, 'scale') || isKeyframed(clip, 'posX') || isKeyframed(clip, 'posY')
  return (
    <Section title="Pan & Zoom" defaultOpen={false}>
      <div className="grid grid-cols-3 gap-1.5 px-3 pb-1">
        {MOVES.map((m) => (
          <button
            key={m.id}
            type="button"
            aria-pressed={move === m.id}
            onClick={() => setMove(m.id)}
            className={cn(
              'flex h-10 flex-col items-center justify-center gap-0.5 rounded border text-[11px] transition-colors',
              move === m.id ? 'border-accent bg-accent/12 text-accent' : 'border-line bg-panel-2 text-fg-muted hover:border-accent/60 hover:text-fg'
            )}
          >
            <m.icon size={14} />
            {m.label}
          </button>
        ))}
      </div>
      <div className="flex h-8 items-center gap-2 px-3">
        <span className="w-[92px] shrink-0 text-[12px] text-fg-muted">Amount</span>
        <Slider value={amount} min={5} max={50} step={1} onChange={setAmount} label="Pan and zoom amount" />
        <span className="w-10 text-right text-[11px] tabular-nums text-fg-muted">{amount}%</span>
      </div>
      <FieldRow label="Easing">
        <SelectField value={easing} options={['linear', 'easeIn', 'easeOut', 'easeInOut']} format={(v) => EASING_LABELS[v as Easing]} onChange={(v) => setEasing(v as Easing)} className="w-full" />
      </FieldRow>
      <div className="flex gap-2 px-3 pt-1">
        <Button
          variant="primary"
          className="grow"
          onClick={() => {
            const [from, to] = panZoomFrames(move, amount / 100, resolution.width, resolution.height)
            applyPanZoom(clip.id, from, to, easing)
          }}
        >
          Apply
        </Button>
        <Button variant="secondary" disabled={!active} onClick={() => resetClipProps(clip.id, ['scale', 'posX', 'posY'])}>
          Remove
        </Button>
      </div>
      <p className="px-3 pt-1.5 text-[11px] leading-snug text-fg-dim">Replaces the clip&apos;s scale and position animation with keyframes at its first and last frame. Fine-tune them in the Animation tab.</p>
    </Section>
  )
}
