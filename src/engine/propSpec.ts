/** How a property is described: the Inspector builds its control from this, the engine reads defaults from it. */

export interface NumberPropSpec {
  type: 'number'
  label: string
  min: number
  max: number
  step: number
  default: number
  unit?: string
}
export interface BoolPropSpec {
  type: 'boolean'
  label: string
  default: boolean
}
export interface StringPropSpec {
  type: 'string'
  label: string
  /** Colours are strings starting with '#'. */
  default: string
  options?: readonly string[]
}
export type PropSpec = NumberPropSpec | BoolPropSpec | StringPropSpec

export const num = (label: string, min: number, max: number, def: number, step = 1, unit?: string): NumberPropSpec => ({ type: 'number', label, min, max, step, default: def, unit })
export const bool = (label: string, def = false): BoolPropSpec => ({ type: 'boolean', label, default: def })
export const str = (label: string, def: string, options?: readonly string[]): StringPropSpec => ({ type: 'string', label, default: def, options })
/** A colour, '#RRGGBB'. */
export const color = (label: string, def: string): StringPropSpec => ({ type: 'string', label, default: def })
