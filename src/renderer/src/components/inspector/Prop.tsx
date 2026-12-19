import type { Clip } from '@shared/project'
import { getProp, specOf, type NumberPropSpec, type PropKey } from '@engine/properties'
import { adjacentKeyframe, keyframeIndexAt, keyframesOf, valueAt } from '@engine/keyframes'
import { useEditor, type EditorState } from '@renderer/store/editorStore'
import { FieldRow, PropertyRow, SelectField, Switch, type KeyframeState } from '@renderer/components/ui/primitives'

const titleCase = (v: string) => v.charAt(0).toUpperCase() + v.slice(1)

/** Color swatch + hex field; supports #RRGGBB and #RRGGBBAA. */
export function ColorField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const rgb = value.slice(0, 7)
  const alpha = value.length === 9 ? value.slice(7) : ''
  return (
    <div className="flex items-center gap-2">
      <label className="relative h-6 w-8 cursor-pointer overflow-hidden rounded border border-line checker">
        <span className="absolute inset-0" style={{ background: value }} />
        <input type="color" value={rgb} onChange={(e) => onChange(e.target.value.toUpperCase() + alpha)} className="absolute inset-0 cursor-pointer opacity-0" />
      </label>
      <span className="font-mono text-[11px] text-fg-muted">{value.toUpperCase()}</span>
    </div>
  )
}

/** The playhead in the clip's local time, clamped into the clip. */
export const clipLocal = (s: EditorState, clip: Clip): number => Math.min(clip.duration, Math.max(0, s.playhead - clip.start))

/**
 * A numeric property row. Keyframed properties show (and edit) their value at
 * the playhead; the selectors return primitives so a row re-renders only when
 * what it shows changes, not on every playhead move.
 */
function NumberProp({ clip, k, spec, keyframe, label }: { clip: Clip; k: PropKey; spec: NumberPropSpec; keyframe: boolean; label?: string }) {
  const setClipProp = useEditor((s) => s.setClipProp)
  const resetClipProps = useEditor((s) => s.resetClipProps)
  const toggleKeyframe = useEditor((s) => s.toggleKeyframe)
  const jumpToKeyframe = useEditor((s) => s.jumpToKeyframe)
  const kfs = keyframesOf(clip, k)
  const value = useEditor((s) => (kfs ? valueAt(kfs, clipLocal(s, clip)) : Number(getProp(clip, k))))
  const state = useEditor((s): KeyframeState => (!kfs ? 'none' : keyframeIndexAt(kfs, clipLocal(s, clip), 0.5 / s.sequence.fps) >= 0 ? 'here' : 'animated'))
  const hasPrev = useEditor((s) => !!kfs && adjacentKeyframe(clip, s.playhead - clip.start, -1, k) !== null)
  const hasNext = useEditor((s) => !!kfs && adjacentKeyframe(clip, s.playhead - clip.start, 1, k) !== null)
  // Rounded to the property's step so an animated value doesn't show float noise.
  const shown = Math.round(value / spec.step) * spec.step
  return (
    <PropertyRow
      label={label ?? spec.label}
      value={Number(shown.toFixed(4))}
      min={spec.min}
      max={spec.max}
      step={spec.step}
      unit={spec.unit}
      defaultValue={spec.default}
      keyframe={
        keyframe
          ? {
              state,
              onToggle: () => toggleKeyframe(clip.id, k),
              onPrev: hasPrev ? () => jumpToKeyframe(clip.id, -1, k) : undefined,
              onNext: hasNext ? () => jumpToKeyframe(clip.id, 1, k) : undefined
            }
          : undefined
      }
      onChange={(v) => setClipProp(clip.id, k, v)}
      onReset={() => resetClipProps(clip.id, [k])}
    />
  )
}

/**
 * Renders the right control for one schema property of a clip.
 * Numbers get slider + field + keyframe + reset; booleans a switch; enums a select.
 */
export function Prop({ clip, k, keyframe = true, label }: { clip: Clip; k: PropKey; keyframe?: boolean; label?: string }) {
  const setClipProp = useEditor((s) => s.setClipProp)
  const spec = specOf(k)
  const value = getProp(clip, k)
  if (!spec) return null

  if (spec.type === 'number') return <NumberProp clip={clip} k={k} spec={spec} keyframe={keyframe} label={label} />
  if (spec.type === 'boolean') {
    return (
      <FieldRow label={label ?? spec.label}>
        <Switch checked={value === true} onChange={(v) => setClipProp(clip.id, k, v)} label={spec.label} />
      </FieldRow>
    )
  }
  if (spec.options) {
    return (
      <FieldRow label={label ?? spec.label}>
        <SelectField value={String(value)} options={spec.options} onChange={(v) => setClipProp(clip.id, k, v)} format={titleCase} className="w-full" />
      </FieldRow>
    )
  }
  if (String(spec.default).startsWith('#')) {
    return (
      <FieldRow label={label ?? spec.label}>
        <ColorField value={String(value)} onChange={(v) => setClipProp(clip.id, k, v)} />
      </FieldRow>
    )
  }
  return (
    <FieldRow label={label ?? spec.label}>
      <input
        value={String(value)}
        onChange={(e) => setClipProp(clip.id, k, e.target.value)}
        className="h-7 w-full rounded border border-line bg-panel-2 px-2 text-[12px] text-fg outline-none focus:border-accent"
      />
    </FieldRow>
  )
}

/** Props of a section header switch (enable/disable a feature). */
export function useToggle(clip: Clip, k: PropKey) {
  const setClipProp = useEditor((s) => s.setClipProp)
  return { enabled: getProp(clip, k) === true, onToggleEnabled: (v: boolean) => setClipProp(clip.id, k, v) }
}

export function useResetter(clip: Clip, keys: PropKey[]) {
  const resetClipProps = useEditor((s) => s.resetClipProps)
  return () => resetClipProps(clip.id, keys)
}
