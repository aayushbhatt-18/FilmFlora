import type { AppliedEffect, Clip, Sequence } from '@shared/project'
import { easeProgress } from '../keyframes'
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
  /** The clip being left (its picture continues through the transition), if one ends where this begins. */
  from?: Clip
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

export function transitionAt(seq: Sequence, clip: Clip, t: number): ActiveTransition | undefined {
  const tr = clip.transitionIn
  const local = t - clip.start
  if (!tr || tr.duration <= 0 || local >= tr.duration || local < 0) return undefined
  // A preset that no longer exists still behaves as a plain dissolve.
  const module = TRANSITIONS.get(tr.presetId) ?? TRANSITIONS.get('cross-dissolve')!
  const p = easeProgress({ easing: tr.easing ?? module.easing }, local / tr.duration)
  const prev = previousClip(seq, clip)
  return { module, p, local, from: prev && withTail(prev, tr.duration) }
}

/** Strength of a filter, 0..1. */
export const filterAmount = (clip: Clip, id: string): number => getNum(clip, fxKey(id, 'amount')) / 100
