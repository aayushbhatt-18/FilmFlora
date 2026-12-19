import { forwardRef, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { Select as RSelect, Slider as RSlider, Switch as RSwitch, Tooltip } from 'radix-ui'
import { Check, ChevronDown, ChevronLeft, ChevronRight, Diamond, RotateCcw } from 'lucide-react'
import { cn } from '@renderer/lib/cn'
import { useShortcutLabel } from '@renderer/lib/shortcuts'
import { onReveal } from './reveal'

/** Shared class strings for Radix menus/popovers so every overlay looks the same. */
export const menuContentClass =
  'z-50 min-w-[200px] rounded-md border border-line bg-menu p-1 text-[12px] text-fg shadow-xl shadow-black/50'
export const menuItemClass =
  'relative flex h-7 cursor-default select-none items-center gap-2 rounded px-2 outline-none data-[highlighted]:bg-accent/15 data-[highlighted]:text-fg data-[disabled]:pointer-events-none data-[disabled]:text-fg-dim'
export const menuSeparatorClass = 'my-1 h-px bg-line'
export const menuLabelClass = 'px-2 py-1 text-[11px] uppercase tracking-wide text-fg-dim'

/** The keys of a menu item: given, or those an action has now. */
export function Shortcut({ action, children }: { action?: string; children?: ReactNode }) {
  return <span className="ml-auto pl-6 text-[11px] text-fg-dim">{useShortcutLabel(action) ?? children}</span>
}

// ------------------------------------------------------------------ Tooltip

export function Tip({ label, shortcut, children, side = 'bottom' }: { label: ReactNode; shortcut?: string; children: ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side={side}
          sideOffset={6}
          className="z-[60] flex items-center gap-2 rounded bg-[#111214] px-2 py-1 text-[11px] text-fg shadow-lg"
        >
          {label}
          {shortcut && <span className="text-fg-dim">{shortcut}</span>}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  )
}

// ------------------------------------------------------------------ Buttons

interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string
  shortcut?: string
  /** Id of the action it does (see lib/shortcuts.ts); the tooltip shows its current keys. */
  action?: string
  active?: boolean
  size?: 'sm' | 'md' | 'lg'
  tipSide?: 'top' | 'bottom' | 'left' | 'right'
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, shortcut, action, active, size = 'md', className, children, tipSide, ...rest },
  ref
) {
  const dims = size === 'sm' ? 'h-6 w-6' : size === 'lg' ? 'h-9 w-9' : 'h-7 w-7'
  return (
    <Tip label={label} shortcut={useShortcutLabel(action) ?? shortcut} side={tipSide}>
      <button
        ref={ref}
        type="button"
        aria-label={label}
        aria-pressed={active}
        className={cn(
          'no-drag inline-flex shrink-0 items-center justify-center rounded text-fg-muted transition-colors',
          'hover:bg-hover hover:text-fg disabled:pointer-events-none disabled:opacity-35',
          'focus-visible:outline focus-visible:outline-1 focus-visible:outline-accent',
          active && 'bg-accent/15 text-accent hover:bg-accent/25 hover:text-accent',
          dims,
          className
        )}
        {...rest}
      >
        {children}
      </button>
    </Tip>
  )
})

/** Forwards its ref: Radix menus opened with `asChild` position themselves against it. */
export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' }>(function Button(
  { variant = 'secondary', className, ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'no-drag inline-flex h-7 items-center justify-center gap-1.5 rounded px-3 text-[12px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40',
        variant === 'primary' && 'bg-accent text-accent-ink hover:bg-accent-hover',
        variant === 'secondary' && 'bg-raised text-fg hover:bg-hover',
        variant === 'ghost' && 'text-fg-muted hover:bg-hover hover:text-fg',
        className
      )}
      {...rest}
    />
  )
})

// ------------------------------------------------------------------ Form controls

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <RSwitch.Root
      checked={checked}
      onCheckedChange={onChange}
      aria-label={label}
      onClick={(e) => e.stopPropagation()}
      className="relative h-[16px] w-[28px] shrink-0 rounded-full bg-[#4a4b52] transition-colors data-[state=checked]:bg-accent"
    >
      <RSwitch.Thumb className="block h-[12px] w-[12px] translate-x-[2px] rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[14px]" />
    </RSwitch.Root>
  )
}

export function SelectField<T extends string>({
  value,
  options,
  onChange,
  className,
  format = (v) => v
}: {
  value: T
  options: readonly T[]
  onChange: (v: T) => void
  className?: string
  format?: (v: T) => string
}) {
  return (
    <RSelect.Root value={value} onValueChange={(v) => onChange(v as T)}>
      <RSelect.Trigger
        className={cn(
          'no-drag inline-flex h-7 min-w-0 items-center justify-between gap-2 rounded border border-line bg-panel-2 px-2 text-[12px] text-fg outline-none hover:border-[#4b4c53] focus-visible:border-accent',
          className
        )}
      >
        <span className="truncate">
          <RSelect.Value>{format(value)}</RSelect.Value>
        </span>
        <RSelect.Icon>
          <ChevronDown size={14} className="text-fg-dim" />
        </RSelect.Icon>
      </RSelect.Trigger>
      <RSelect.Portal>
        <RSelect.Content position="popper" sideOffset={4} className={cn(menuContentClass, 'max-h-[320px] min-w-[var(--radix-select-trigger-width)]')}>
          <RSelect.Viewport>
            {options.map((o) => (
              <RSelect.Item key={o} value={o} className={menuItemClass}>
                <RSelect.ItemText>{format(o)}</RSelect.ItemText>
                <RSelect.ItemIndicator className="ml-auto">
                  <Check size={13} className="text-accent" />
                </RSelect.ItemIndicator>
              </RSelect.Item>
            ))}
          </RSelect.Viewport>
        </RSelect.Content>
      </RSelect.Portal>
    </RSelect.Root>
  )
}

export function Slider({
  value,
  min,
  max,
  step,
  onChange,
  className,
  label
}: {
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
  className?: string
  label?: string
}) {
  return (
    <RSlider.Root
      className={cn('relative flex h-4 grow touch-none select-none items-center', className)}
      value={[value]}
      min={min}
      max={max}
      step={step}
      onValueChange={(v) => onChange(v[0])}
    >
      <RSlider.Track className="relative h-[3px] grow rounded-full bg-[#4a4b52]">
        <RSlider.Range className="absolute h-full rounded-full bg-accent" />
      </RSlider.Track>
      <RSlider.Thumb aria-label={label} className="block h-3 w-3 rounded-full border-2 border-accent bg-white shadow outline-none focus-visible:ring-2 focus-visible:ring-accent/50" />
    </RSlider.Root>
  )
}

/** Number field that commits on blur/Enter so typing intermediate values does not spam history. */
export function NumberField({
  value,
  min,
  max,
  step,
  onChange,
  unit,
  className,
  label
}: {
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
  unit?: string
  className?: string
  /** Accessible name (screen readers, keyboard users and tests). */
  label?: string
}) {
  const decimals = step < 1 ? Math.min(2, String(step).split('.')[1]?.length ?? 1) : 0
  const shown = value.toFixed(decimals)
  // While the user types, the field shows their draft; otherwise always the live value
  // (rendered in the same commit, so an animated value never lags a frame behind).
  const [draft, setDraft] = useState<string | null>(null)
  // Escape blurs the field too; the blur must not commit what was cancelled.
  const cancelled = useRef(false)
  const commit = () => {
    if (cancelled.current) {
      cancelled.current = false
      setDraft(null)
      return
    }
    if (draft === null) return
    const n = Number(draft)
    setDraft(null)
    if (draft.trim() !== '' && Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)))
  }
  return (
    <div className={cn('flex h-6 w-[68px] shrink-0 items-center rounded border border-line bg-panel-2 px-1.5 focus-within:border-accent', className)}>
      <input
        type="number"
        aria-label={label}
        value={draft ?? shown}
        step={step}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            cancelled.current = true
            ;(e.target as HTMLInputElement).blur()
          }
        }}
        className="w-full min-w-0 bg-transparent text-right text-[11px] tabular-nums text-fg outline-none"
      />
      {unit && <span className="pl-0.5 text-[10px] text-fg-dim">{unit}</span>}
    </div>
  )
}

/**
 * Keyframe state of a property at the playhead: not animated, animated with
 * no keyframe here, or a keyframe exactly here.
 */
export type KeyframeState = 'none' | 'animated' | 'here'

/** ‹ ◆ › — previous keyframe, add/remove a keyframe at the playhead, next keyframe. */
export function KeyframeControl({
  label,
  state,
  onToggle,
  onPrev,
  onNext
}: {
  label: string
  state: KeyframeState
  onToggle: () => void
  onPrev?: () => void
  onNext?: () => void
}) {
  const nav = 'inline-flex h-6 w-3.5 shrink-0 items-center justify-center rounded text-fg-dim hover:bg-hover hover:text-fg disabled:opacity-30'
  return (
    <div className="flex shrink-0 items-center" data-keyframe-state={state}>
      {state !== 'none' && (
        <Tip label={`Previous ${label} keyframe`} side="left">
          <button type="button" aria-label={`Previous ${label} keyframe`} className={nav} onClick={onPrev} disabled={!onPrev}>
            <ChevronLeft size={11} />
          </button>
        </Tip>
      )}
      <IconButton label={state === 'here' ? `Remove ${label} keyframe` : `Add ${label} keyframe`} size="sm" onClick={onToggle} tipSide="left">
        <Diamond size={12} className={state === 'here' ? 'fill-accent text-accent' : state === 'animated' ? 'text-accent' : ''} />
      </IconButton>
      {state !== 'none' && (
        <Tip label={`Next ${label} keyframe`} side="left">
          <button type="button" aria-label={`Next ${label} keyframe`} className={nav} onClick={onNext} disabled={!onNext}>
            <ChevronRight size={11} />
          </button>
        </Tip>
      )}
    </div>
  )
}

/** Slider + number field + keyframe controls + reset: the standard inspector row. */
export function PropertyRow({
  label,
  value,
  min,
  max,
  step,
  unit,
  defaultValue,
  keyframe,
  onChange,
  onReset
}: {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  defaultValue: number
  /** Keyframe controls; omitted for properties that can't be animated. */
  keyframe?: { state: KeyframeState; onToggle: () => void; onPrev?: () => void; onNext?: () => void }
  onChange: (v: number) => void
  onReset: () => void
}) {
  // Slider spans a sane range even when the schema allows huge values (positions).
  const changed = Math.abs(value - defaultValue) > 1e-9 || (keyframe && keyframe.state !== 'none')
  return (
    <div className="group flex h-8 items-center gap-2 px-3" data-prop={label}>
      <span className="w-[92px] shrink-0 truncate text-[12px] text-fg-muted" title={label}>
        {label}
      </span>
      <Slider value={Math.min(max, Math.max(min, value))} min={min} max={max} step={step} onChange={onChange} label={label} />
      <NumberField value={value} min={min} max={max} step={step} unit={unit} onChange={onChange} label={`${label} value`} />
      {keyframe && <KeyframeControl label={label} {...keyframe} />}
      <IconButton label="Reset" size="sm" onClick={onReset} disabled={!changed} tipSide="left">
        <RotateCcw size={12} />
      </IconButton>
    </div>
  )
}

export function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center gap-2 px-3 py-0.5">
      <span className="w-[92px] shrink-0 truncate text-[12px] text-fg-muted">{label}</span>
      <div className="flex min-w-0 grow items-center gap-2">{children}</div>
    </div>
  )
}

/** Collapsible inspector section, optionally with an enable switch in its header. */
export function Section({
  title,
  children,
  defaultOpen = true,
  enabled,
  onToggleEnabled,
  onReset,
  actions
}: {
  title: string
  children?: ReactNode
  defaultOpen?: boolean
  enabled?: boolean
  onToggleEnabled?: (v: boolean) => void
  onReset?: () => void
  /** Extra header buttons (clicks don't toggle the section). */
  actions?: ReactNode
}) {
  const [open, setOpen] = useState(defaultOpen)
  const ref = useRef<HTMLElement>(null)
  useEffect(
    () =>
      onReveal(title, () => {
        setOpen(true)
        requestAnimationFrame(() => void ref.current?.scrollIntoView({ block: 'center' }))
      }),
    [title]
  )
  const hasBody = !!children && (enabled === undefined || enabled)
  return (
    <section ref={ref} className="border-b border-line-soft">
      <div className="flex h-9 cursor-pointer items-center gap-1.5 px-2 hover:bg-white/[0.02]" onClick={() => setOpen((o) => !o)}>
        <ChevronRight size={14} className={cn('text-fg-dim transition-transform', open && hasBody && 'rotate-90', !hasBody && 'opacity-0')} />
        <span className="grow text-[12px] font-medium text-fg">{title}</span>
        {actions && <span onClick={(e) => e.stopPropagation()}>{actions}</span>}
        {onReset && (
          <span onClick={(e) => e.stopPropagation()}>
            <IconButton label={`Reset ${title}`} size="sm" onClick={onReset}>
              <RotateCcw size={12} />
            </IconButton>
          </span>
        )}
        {onToggleEnabled && <Switch checked={!!enabled} onChange={onToggleEnabled} label={`Enable ${title}`} />}
      </div>
      {open && hasBody && <div className="pb-2">{children}</div>}
    </section>
  )
}

/** Underlined tab strip used by the inspector and dialogs. */
export function TabStrip<T extends string>({ tabs, value, onChange, className }: { tabs: { id: T; label: string }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div role="tablist" className={cn('flex h-9 shrink-0 items-end gap-4 border-b border-line px-3', className)}>
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          aria-selected={t.id === value}
          onClick={() => onChange(t.id)}
          className={cn(
            '-mb-px h-9 border-b-2 text-[12px] font-medium transition-colors',
            t.id === value ? 'border-accent text-fg' : 'border-transparent text-fg-muted hover:text-fg'
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="flex h-7 min-w-0 grow items-center gap-1.5 rounded border border-line bg-panel-2 px-2 focus-within:border-accent">
      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-fg-dim">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-w-0 bg-transparent text-[12px] text-fg outline-none placeholder:text-fg-dim"
        onKeyDown={(e) => e.key === 'Escape' && onChange('')}
      />
    </div>
  )
}
