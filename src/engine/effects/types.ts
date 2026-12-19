import type { Easing } from '@shared/project'
import type { PropSpec } from '../propSpec'

/**
 * Shapes of the preset registry. Every effect, transition and filter is one
 * self-contained module file; adding a preset means adding one file (the
 * registry collects the folders automatically).
 */

export type ParamSpecs = Record<string, PropSpec>

interface PresetBase {
  /** Stable id, saved in projects (kebab-case, equal to the file name). */
  id: string
  name: string
  category: string
  /** Shown in the library's Popular group. */
  popular?: boolean
}

/**
 * A picture effect. `glsl` defines `vec4 effect(vec2 uv)`: uv runs from the
 * picture's top-left (0,0) to bottom-right (1,1), colours are premultiplied,
 * and each param is available as the uniform `p_<key>` (float; vec3 for
 * colours; the option's index for choices). See `EFFECT_PRELUDE` for helpers.
 */
export interface EffectModule extends PresetBase {
  kind: 'effect'
  params: ParamSpecs
  glsl: string
  /** Times the shader runs (`u_pass` counts up; `src` reads the previous pass, `orig` the input). Default 1. */
  passes?: number
  /** Library card: clip time shown while the card is idle (seconds). */
  thumbnail: { time: number }
  /** Rough CSS filter for the CPU fallback renderer; omitted when there is no sensible one. */
  css?: string
}

/**
 * A transition. `glsl` defines `vec4 transition(vec2 uv, float p)`; `A(uv)`
 * is the outgoing picture, `B(uv)` the incoming one. It must return exactly
 * A at p = 0 and B at p = 1 (checked for every module by the tests).
 */
export interface TransitionModule extends PresetBase {
  kind: 'transition'
  params: ParamSpecs
  glsl: string
  /** Library card: progress shown while idle (0..1). */
  thumbnail: { progress: number }
  /** Default easing when applied. */
  easing: Easing
}

/** RGB triple; tints are offsets around 0. */
export type Rgb = [number, number, number]

/** A colour look, described by what it does. Baked into a 3D LUT that the GPU samples. */
export interface Grade {
  /** Stops. */
  exposure?: number
  /** −1..1 around mid grey. */
  contrast?: number
  /** −1 (grey) .. 1 (double). */
  saturation?: number
  /** −1 (blue) .. 1 (orange). */
  temperature?: number
  /** −1 (green) .. 1 (magenta). */
  tint?: number
  /** Lifts blacks, 0..1. */
  fade?: number
  /** Pulls whites down, 0..1. */
  roll?: number
  /** Degrees. */
  hueShift?: number
  /** Colour added in shadows / mid-tones / highlights. */
  shadowTint?: Rgb
  midTint?: Rgb
  highTint?: Rgb
  /** Pushes warm colours to orange and the rest to teal, 0..1. */
  tealOrange?: number
  /** Black & white: channel weights. */
  mono?: Rgb
  /** Output gamma: below 1 opens the mid-tones. */
  gamma?: number
}

/** A one-click look. Its shader is the shared LUT sampler; `grade` is what makes it different. */
export interface FilterModule extends PresetBase {
  kind: 'filter'
  params: ParamSpecs
  grade: Grade
}

export type PresetModule = EffectModule | TransitionModule | FilterModule
