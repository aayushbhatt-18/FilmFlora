import type { AppliedEffect, Clip, Sequence } from '@shared/project'
import { easeProgress, shiftKeyframes } from '../keyframes'
import { getNum, getProp, getStr } from '../properties'
import { windowOf } from '../speed'
import { uniformValue } from './glsl'
import { effectOrFilter, fxKey, TRANSITIONS, trKey } from './registry'
import type { EffectModule, FilterModule, ParamSpecs, TransitionModule } from './types'

/** Bridges clips and the preset registry: what is applied, with which values, at which progress. */

/** The clip's switched-on effects and filters, in order. Unknown ids (a newer project) are skipped. */
export function activeEffects(clip: Clip): { fx: AppliedEffect; module: EffectModule | FilterModule }[] {
  const out: { fx: AppliedEffect; module: EffectModule | FilterModule }[] = []
  for (const fx of clip.effects) {
    const module = fx.disabled ? undefined : effectOrFilter(fx.presetId)
    if (module) out.push({ fx, module })
  }
  return out
}

export type UniformValues = Record<string, number | [number, number, number]>

/** Parameter uniforms (`p_<key>`) for a preset on an (animated) clip. */
export function paramUniforms(clip: Clip, space: 'fx' | 'tr', id: string, params: ParamSpecs): UniformValues {
  const key = space === 'fx' ? fxKey : trKey
  const out: UniformValues = {}
  for (const [k, spec] of Object.entries(params)) out[`p_${k}`] = uniformValue(spec, getProp(clip, key(id, k)))
  return out
}
/** The same with every parameter at its default (library thumbnails). */
export function defaultUniforms(params: ParamSpecs): UniformValues {
  return Object.fromEntries(Object.entries(params).map(([k, s]) => [`p_${k}`, uniformValue(s, s.default)]))
}

export interface ActiveTransition {
  module: TransitionModule
  /** Eased progress, 0..1. */
  p: number
  /** Seconds since it started. */
  local: number
  /** The clip being left (its picture continues through the transition), if one ends at the cut. */
  from?: Clip
  /** The clip it leads into, which the transition belongs to. */
  to: Clip
  /** Still before the cut: the timeline shows `from`, and `to` is already playing in. */
  beforeCut: boolean
}

const handles = new WeakMap<Clip, { extra: number; clip: Clip }>()

/**
 * The outgoing clip with its tail extended by `extra` seconds, so footage
 * trimmed off its end keeps playing during the transition (at the end of the
 * media the last frame holds). Cached, so it stays the same object.
 */
export function withTail(clip: Clip, extra: number): Clip {
  const hit = handles.get(clip)
  if (hit && hit.extra === extra) return hit.clip
  // Presets timed from the clip's end have already taken it off screen: leave those clips alone.
  const timed = getStr(clip, 'motionOut') !== 'None' || getStr(clip, 'motionIn') === 'Ken Burns' || (clip.kind === 'title' && getStr(clip, 'animOut') !== 'None')
  const out = timed ? clip : { ...clip, ...windowOf(clip, 0, clip.duration + extra) }
  handles.set(clip, { extra, clip: out })
  return out
}

/** The clip that ends where `clip` starts on the same track. */
export function previousClip(seq: Sequence, clip: Clip): Clip | undefined {
  const tolerance = 0.5 / seq.fps
  return seq.clips.find((c) => c.trackId === clip.trackId && c.id !== clip.id && Math.abs(c.start + c.duration - clip.start) < tolerance)
}

/** The clip with a transition that starts where `clip` ends on the same track. */
function nextWithTransition(seq: Sequence, clip: Clip): Clip | undefined {
  const tolerance = 0.5 / seq.fps
  return seq.clips.find((c) => c.transitionIn && c.trackId === clip.trackId && c.id !== clip.id && Math.abs(clip.start + clip.duration - c.start) < tolerance)
}

/** The longest part of a transition into `clip` that can lie on the clip before it. */
export function maxLead(clip: Clip, prev: Clip | undefined): number {
  // Presets timed from the clip's start would begin too early: those clips come in at the cut.
  const timed = getStr(clip, 'motionIn') !== 'None' || (clip.kind === 'title' && getStr(clip, 'animIn') !== 'None')
  return prev && !timed ? prev.duration / 2 : 0
}

/**
 * When the transition into `clip` plays (timeline seconds): centred on the cut,
 * so it covers the end of one clip and the start of the next. A short first
 * clip gives at most half of itself; the second clip takes the rest.
 */
export function transitionSpan(clip: Clip, prev: Clip | undefined, duration = clip.transitionIn?.duration ?? 0): { start: number; end: number; lead: number } {
  const lead = Math.min(duration / 2, maxLead(clip, prev))
  return { start: clip.start - lead, end: clip.start - lead + duration, lead }
}

/** The transition length that puts its left or right edge at timeline time `t`. */
export function durationForEdge(clip: Clip, prev: Clip | undefined, edge: 'left' | 'right', t: number): number {
  const most = maxLead(clip, prev)
  if (edge === 'left') return 2 * Math.min(most, Math.max(0, clip.start - t))
  const tail = Math.max(0, t - clip.start)
  return tail + Math.min(tail, most)
}

const heads = new WeakMap<Clip, { lead: number; clip: Clip }>()

/**
 * The incoming clip with `lead` seconds added before its start, so footage
 * trimmed off its head plays during the transition (before the start of the
 * media the first frame holds). Cached like withTail.
 */
export function withHead(clip: Clip, lead: number): Clip {
  if (lead <= 0) return clip
  const hit = heads.get(clip)
  if (hit && hit.lead === lead) return hit.clip
  const out = shiftKeyframes({ ...clip, ...windowOf(clip, -lead, clip.duration), start: clip.start - lead }, lead)
  heads.set(clip, { lead, clip: out })
  return out
}

/** How `clip` enters the picture: with the footage its transition needs before the cut. */
export function entering(seq: Sequence, clip: Clip): Clip {
  return clip.transitionIn ? withHead(clip, transitionSpan(clip, previousClip(seq, clip)).lead) : clip
}

/** The transition playing at `t`, where `clip` is the one the timeline shows then. */
export function transitionAt(seq: Sequence, clip: Clip, t: number): ActiveTransition | undefined {
  const at = (to: Clip, prev: Clip | undefined, beforeCut: boolean): ActiveTransition | undefined => {
    const tr = to.transitionIn
    if (!tr || tr.duration <= 0) return undefined
    const span = transitionSpan(to, prev)
    if (t < span.start || t >= span.end) return undefined
    // A preset that no longer exists still behaves as a plain dissolve.
    const module = TRANSITIONS.get(tr.presetId) ?? TRANSITIONS.get('cross-dissolve')!
    const local = t - span.start
    const p = easeProgress({ easing: tr.easing ?? module.easing }, local / tr.duration)
    return { module, p, local, beforeCut, to: beforeCut ? withHead(to, span.lead) : to, from: beforeCut ? prev : prev && withTail(prev, span.end - to.start) }
  }
  const own = at(clip, previousClip(seq, clip), false)
  if (own) return own
  const next = nextWithTransition(seq, clip)
  return next && at(next, clip, true)
}

/** Strength of a filter, 0..1. */
export const filterAmount = (clip: Clip, id: string): number => getNum(clip, fxKey(id, 'amount')) / 100
