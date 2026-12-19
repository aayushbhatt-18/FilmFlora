import { useState } from 'react'
import { ChevronDown, ChevronRight, ChevronUp, Eye, EyeOff, Trash } from 'lucide-react'
import type { AppliedEffect, Clip, Easing } from '@shared/project'
import { EASING_LABELS } from '@engine/keyframes'
import { previousClip } from '@engine/effects/applied'
import { effectOrFilter, fxKey, TRANSITIONS, trKey } from '@engine/effects/registry'
import { useEditor } from '@renderer/store/editorStore'
import { FieldRow, IconButton, NumberField, Section, SelectField, Slider } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'
import { Prop } from './Prop'

/** Puts the cursor in the transition's length field, once the Inspector shows it. */
export const focusTransitionDuration = (): void =>
  void setTimeout(() => {
    const field = document.querySelector<HTMLInputElement>('input[aria-label="Transition duration value"]')
    field?.focus()
    field?.select()
  }, 80)

/** The transition into this clip: length, easing and its own parameters. */
export function TransitionCard({ clip }: { clip: Clip }) {
  const removeTransition = useEditor((s) => s.removeTransition)
  const setDuration = useEditor((s) => s.setTransitionDuration)
  const setEasing = useEditor((s) => s.setTransitionEasing)
  const hasPrevious = useEditor((s) => !!previousClip(s.sequence, clip))
  const tr = clip.transitionIn!
  const module = TRANSITIONS.get(tr.presetId)
  const max = Math.min(10, clip.duration / 2)
  return (
    <div className="mb-1.5 rounded bg-panel-2/60 pb-1" data-applied={tr.presetId}>
      <div className="flex h-8 items-center gap-2 px-2">
        <span className="rounded bg-[#4DA3FF]/20 px-1 text-[10px] font-semibold text-[#8cc4ff]">TRANSITION</span>
        <span className="grow truncate text-[12px]">{tr.name}</span>
        <IconButton label="Remove transition" size="sm" onClick={() => removeTransition(clip.id)}>
          <Trash size={12} />
        </IconButton>
      </div>
      <FieldRow label="Duration">
        <Slider value={tr.duration} min={0.1} max={max} step={0.05} onChange={(v) => setDuration(clip.id, v)} label="Transition duration" />
        <NumberField value={tr.duration} min={0.1} max={max} step={0.05} unit="s" onChange={(v) => setDuration(clip.id, v)} label="Transition duration value" />
      </FieldRow>
      <FieldRow label="Easing">
        <SelectField
          value={tr.easing ?? module?.easing ?? 'linear'}
          options={['linear', 'easeIn', 'easeOut', 'easeInOut']}
          format={(v) => EASING_LABELS[v as Easing]}
          onChange={(v) => setEasing(clip.id, v as Easing)}
          className="w-full"
        />
      </FieldRow>
      {module && Object.keys(module.params).map((p) => <Prop key={p} clip={clip} k={trKey(module.id, p)} keyframe={false} />)}
      {!hasPrevious && <p className="px-3 pt-1 text-[11px] leading-snug text-fg-dim">No clip ends right before this one, so it comes in over what is underneath.</p>}
    </div>
  )
}

function EffectCard({ clip, fx, first, last }: { clip: Clip; fx: AppliedEffect; first: boolean; last: boolean }) {
  const [open, setOpen] = useState(true)
  const { removeEffect, toggleEffect, moveEffect } = useEditor.getState()
  const module = effectOrFilter(fx.presetId)
  return (
    <div className={cn('mb-1.5 rounded bg-panel-2/60', open && 'pb-1')} data-applied={fx.presetId}>
      <div className="flex h-8 items-center gap-1 pl-1 pr-1">
        <button type="button" aria-expanded={open} aria-label={`${open ? 'Collapse' : 'Expand'} ${fx.name}`} onClick={() => setOpen(!open)} className="flex min-w-0 grow items-center gap-1.5 text-left">
          <ChevronRight size={13} className={cn('shrink-0 text-fg-dim transition-transform', open && 'rotate-90')} />
          <span className="rounded bg-accent/15 px-1 text-[10px] font-semibold uppercase text-accent">{fx.category}</span>
          <span className={cn('truncate text-[12px]', fx.disabled && 'text-fg-dim line-through')}>{fx.name}</span>
        </button>
        <IconButton label={`Move ${fx.name} up`} size="sm" disabled={first} onClick={() => moveEffect(clip.id, fx.presetId, -1)}>
          <ChevronUp size={12} />
        </IconButton>
        <IconButton label={`Move ${fx.name} down`} size="sm" disabled={last} onClick={() => moveEffect(clip.id, fx.presetId, 1)}>
          <ChevronDown size={12} />
        </IconButton>
        <IconButton label={fx.disabled ? `Turn on ${fx.name}` : `Turn off ${fx.name}`} size="sm" onClick={() => toggleEffect(clip.id, fx.presetId)}>
          {fx.disabled ? <EyeOff size={12} /> : <Eye size={12} />}
        </IconButton>
        <IconButton label={`Remove ${fx.name}`} size="sm" onClick={() => removeEffect(clip.id, fx.presetId)}>
          <Trash size={12} />
        </IconButton>
      </div>
      {open && !module && <p className="px-3 pb-1 text-[11px] text-fg-dim">This preset isn't available in this version of FilmFlora.</p>}
      {open && module && Object.keys(module.params).map((p) => <Prop key={p} clip={clip} k={fxKey(module.id, p)} />)}
    </div>
  )
}

export function EffectsSection({ clip }: { clip: Clip }) {
  if (clip.effects.length === 0 && !clip.transitionIn) return null
  return (
    <Section title="Applied Effects & Filters">
      <div className="px-2">
        {clip.transitionIn && <TransitionCard clip={clip} />}
        {clip.effects.map((fx, i) => (
          <EffectCard key={fx.presetId} clip={clip} fx={fx} first={i === 0} last={i === clip.effects.length - 1} />
        ))}
      </div>
    </Section>
  )
}
