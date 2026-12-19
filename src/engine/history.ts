import type { Clip, Sequence } from '@shared/project'
import { effectOrFilter } from './effects/registry'
import { specOf } from './properties'

/** Says in a few words what changed between two states of the timeline, for the history panel. */

type State = Pick<Sequence, 'tracks' | 'clips' | 'markers' | 'aspect' | 'resolution' | 'masterVolume'>

const KIND: Record<Clip['kind'], string> = { video: 'video', image: 'image', audio: 'audio', title: 'title', sticker: 'sticker' }
const EPS = 1e-6
const near = (a: number, b: number) => Math.abs(a - b) < EPS
const named = (c: Clip) => `"${c.name.length > 24 ? `${c.name.slice(0, 23)}…` : c.name}"`

function propLabel(key: string): string {
  const spec = specOf(key)
  const fx = key.startsWith('fx.') ? effectOrFilter(key.split('.')[1])?.name : undefined
  return fx ? `${fx}: ${spec?.label ?? 'setting'}` : (spec?.label ?? 'a setting')
}

function changedKeys(a: Record<string, unknown>, b: Record<string, unknown>): string[] {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k])
}

function clipChange(a: Clip, b: Clip): string | null {
  if (a.speed !== b.speed && (a.ramp !== b.ramp || !b.ramp) && !near(a.duration, b.duration)) return b.ramp ? 'Speed ramp' : `Speed ${Number(b.speed.toFixed(2))}×`
  if (a.ramp !== b.ramp) return 'Speed ramp'
  if (a.reversed !== b.reversed) return b.reversed ? 'Reverse' : 'Unreverse'
  if (a.muted !== b.muted) return b.muted ? 'Mute clip' : 'Unmute clip'
  if (a.effects !== b.effects && a.effects.length + b.effects.length > 0) {
    const added = b.effects.find((e) => !a.effects.some((x) => x.presetId === e.presetId))
    const gone = a.effects.find((e) => !b.effects.some((x) => x.presetId === e.presetId))
    return added && gone ? `Replace ${gone.name} with ${added.name}` : added ? `Add ${added.name}` : gone ? `Remove ${gone.name}` : 'Change effects'
  }
  if (a.transitionIn !== b.transitionIn) {
    if (!b.transitionIn) return 'Remove transition'
    return !a.transitionIn ? `Add ${b.transitionIn.name}` : a.transitionIn.presetId === b.transitionIn.presetId ? 'Change transition' : `Replace transition with ${b.transitionIn.name}`
  }
  const kf = changedKeys(a.keyframes, b.keyframes)
  if (kf.length) return kf.length === 1 ? `Keyframes: ${propLabel(kf[0])}` : 'Change keyframes'
  const props = changedKeys(a.props, b.props)
  if (props.includes('text')) return 'Edit text'
  if (props.length) return props.length === 1 ? propLabel(props[0]) : props.some((p) => p === 'posX' || p === 'scale') ? 'Transform' : props.some((p) => p.startsWith('crop')) ? 'Crop' : `Change ${props.length} settings`
  if (a.trackId !== b.trackId) return 'Move to another track'
  if (!near(a.duration, b.duration)) return 'Trim'
  if (!near(a.start, b.start)) return 'Move'
  if (!near(a.sourceIn, b.sourceIn)) return 'Slip'
  if (a.linkedId !== b.linkedId) return b.linkedId ? 'Link' : 'Detach audio'
  if (a.track !== b.track) return b.track ? 'Track motion' : 'Remove tracking'
  return null
}

export function describeEdit(a: State, b: State): string {
  if (a.aspect !== b.aspect || a.resolution !== b.resolution) return `Frame size ${b.resolution.width}×${b.resolution.height}`
  if (a.masterVolume !== b.masterVolume) return 'Master volume'
  if (a.clips !== b.clips) {
    const before = new Map(a.clips.map((c) => [c.id, c]))
    const after = new Map(b.clips.map((c) => [c.id, c]))
    const added = b.clips.filter((c) => !before.has(c.id))
    const removed = a.clips.filter((c) => !after.has(c.id))
    const changed = b.clips.filter((c) => before.has(c.id) && before.get(c.id) !== c)
    const main = (cs: Clip[]) => cs.find((c) => c.kind !== 'audio') ?? cs[0]
    if (added.length && removed.length) return 'Replace clips'
    if (added.length) {
      // A split: the new piece plays the rest of a clip that got shorter.
      const m = main(added)
      const parent = changed.find((c) => c.name === m.name && c.mediaId === m.mediaId && before.get(c.id)!.duration > c.duration + EPS)
      if (parent) return `Split ${named(parent)}`
      return added.filter((c) => c.kind !== 'audio').length > 1 ? `Add ${added.length} clips` : `Add ${KIND[m.kind]} ${named(m)}`
    }
    if (removed.length) return removed.filter((c) => c.kind !== 'audio').length > 1 ? `Delete ${removed.length} clips` : `Delete ${named(main(removed))}`
    // Several clips changed: the one with more than a shift in time says what happened.
    const told = changed.map((c) => ({ c, what: clipChange(before.get(c.id)!, c) })).filter((x) => x.what)
    const best = told.find((x) => x.what !== 'Move') ?? told[0]
    if (best) return `${best.what} – ${named(best.c)}`
  }
  if (a.tracks !== b.tracks) return a.tracks.length < b.tracks.length ? 'Add track' : a.tracks.length > b.tracks.length ? 'Delete track' : 'Change track'
  if (a.markers !== b.markers) return a.markers.length <= b.markers.length ? 'Add markers' : 'Remove markers'
  return 'Edit'
}
