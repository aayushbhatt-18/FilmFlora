/// <reference types="vite/types/importMeta.d.ts" />
import type { PropSpec } from '../propSpec'
import type { EffectModule, FilterModule, PresetModule, TransitionModule } from './types'

/**
 * The preset registry. Vite collects every module in the three folders at
 * build time, so a new effect, transition or filter is one new file.
 */
const collect = <T extends PresetModule>(files: Record<string, unknown>): Map<string, T> => {
  const map = new Map<string, T>()
  for (const [path, mod] of Object.entries(files)) {
    const m = mod as T
    const file = path.slice(path.lastIndexOf('/') + 1, -3)
    if (m.id !== file) throw new Error(`Preset "${m.id}" must live in ${m.id}.ts (found in ${file}.ts)`)
    map.set(m.id, m)
  }
  return map
}

export const EFFECTS = collect<EffectModule>(import.meta.glob('./effects/*.ts', { eager: true, import: 'default' }))
export const TRANSITIONS = collect<TransitionModule>(import.meta.glob('./transitions/*.ts', { eager: true, import: 'default' }))
export const FILTERS = collect<FilterModule>(import.meta.glob('./filters/*.ts', { eager: true, import: 'default' }))

/** Any applied effect or filter by id (the two share one id space). */
export const effectOrFilter = (id: string): EffectModule | FilterModule | undefined => EFFECTS.get(id) ?? FILTERS.get(id)

/**
 * Preset parameters are stored on the clip next to its other properties, as
 * `fx.<presetId>.<param>` and `tr.<presetId>.<param>`, so undo, keyframes,
 * copy/paste and splitting work on them without special cases.
 */
export type ParamKey = `fx.${string}.${string}` | `tr.${string}.${string}`
export const fxKey = (presetId: string, param: string): ParamKey => `fx.${presetId}.${param}`
export const trKey = (presetId: string, param: string): ParamKey => `tr.${presetId}.${param}`

/** The spec behind a parameter key, or undefined when the preset or parameter doesn't exist. */
export function paramSpec(key: string): PropSpec | undefined {
  const [space, id, param] = key.split('.')
  const m = space === 'fx' ? effectOrFilter(id) : space === 'tr' ? TRANSITIONS.get(id) : undefined
  return m?.params[param]
}
