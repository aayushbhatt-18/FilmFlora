import { num } from '../propSpec'
import type { EffectModule, FilterModule, TransitionModule } from './types'

/** Type-checked constructors for preset modules. */
export const defineEffect = (m: Omit<EffectModule, 'kind'>): EffectModule => ({ kind: 'effect', ...m })
export const defineTransition = (m: Omit<TransitionModule, 'kind'>): TransitionModule => ({ kind: 'transition', ...m })
export const defineFilter = (m: Omit<FilterModule, 'kind' | 'params'>): FilterModule => ({
  kind: 'filter',
  params: { amount: num('Intensity', 0, 100, 100, 1, '%') },
  ...m
})
