import type { Grade } from '../effects/types'
import { FILTERS } from '../effects/registry'
import { bakeGrade, type Lut3D } from './grade'

/** The 30 built-in LUTs (all original recipes), and the lookup of any LUT by id. */

export interface LutInfo {
  id: string
  name: string
  group: string
}

const BUILT_IN: [group: string, looks: [name: string, grade: Grade][]][] = [
  [
    'Film',
    [
      ['Emulsion 100', { contrast: 0.16, fade: 0.03, saturation: 0.05, shadowTint: [0, 0.004, 0.015], highTint: [0.015, 0.008, -0.01] }],
      ['Emulsion 400', { contrast: 0.22, fade: 0.06, saturation: -0.04, shadowTint: [-0.01, 0.01, 0.02], highTint: [0.025, 0.012, -0.015] }],
      ['Emulsion 800', { contrast: 0.14, fade: 0.1, saturation: -0.1, temperature: 0.06, shadowTint: [0, 0.01, 0.03] }],
      ['Tungsten Stock', { temperature: -0.18, contrast: 0.18, shadowTint: [-0.01, 0.005, 0.04], highTint: [0.03, 0.015, -0.01] }],
      ['Daylight Slide', { contrast: 0.34, saturation: 0.22, exposure: 0.04 }],
      ['Projection Print', { contrast: 0.4, saturation: 0.02, fade: 0.02, highTint: [0.02, 0.01, -0.03], shadowTint: [-0.01, 0, 0.015] }]
    ]
  ],
  [
    'Cinema',
    [
      ['Harbor Teal', { tealOrange: 0.45, contrast: 0.14, fade: 0.03 }],
      ['Ember Night', { exposure: -0.2, contrast: 0.26, tealOrange: 0.6, shadowTint: [0, -0.01, 0.03] }],
      ['Dry Canyon', { temperature: 0.26, saturation: -0.18, contrast: 0.28, midTint: [0.02, 0.01, -0.02] }],
      ['Neon Alley', { contrast: 0.24, shadowTint: [0.04, -0.02, 0.08], highTint: [-0.02, 0.04, 0.03], saturation: 0.15 }],
      ['Green Code', { tint: -0.35, contrast: 0.26, saturation: -0.25, shadowTint: [-0.02, 0.02, -0.01] }],
      ['Cold Case', { temperature: -0.25, saturation: -0.38, contrast: 0.3, exposure: -0.08 }],
      ['War Diary', { saturation: -0.48, contrast: 0.34, temperature: 0.08, shadowTint: [0, 0.01, 0.01] }],
      ['Rom-Com', { temperature: 0.12, gamma: 0.88, saturation: 0.1, fade: 0.04, highTint: [0.02, 0.005, 0] }]
    ]
  ],
  [
    'Creative',
    [
      ['Peach Sky', { midTint: [0.05, 0.01, 0.01], highTint: [0.05, 0.02, -0.01], fade: 0.08, saturation: -0.05 }],
      ['Lavender Haze', { midTint: [0.02, -0.02, 0.05], fade: 0.12, saturation: -0.12, highTint: [0.02, 0, 0.03] }],
      ['Mint Cream', { highTint: [-0.02, 0.03, 0.01], fade: 0.1, saturation: -0.18, gamma: 0.9 }],
      ['Infra Dream', { hueShift: 38, saturation: 0.1, contrast: 0.1, highTint: [0.03, 0, 0.02] }],
      ['Cyber Pink', { hueShift: -14, shadowTint: [0.05, -0.03, 0.09], saturation: 0.3, contrast: 0.2 }],
      ['Copper Plate', { mono: [0.4, 0.45, 0.15], midTint: [0.09, 0.01, -0.06], contrast: 0.2 }],
      ['Cyanotype', { mono: [0.3, 0.5, 0.2], midTint: [-0.1, 0, 0.12], shadowTint: [-0.02, 0.01, 0.1], highTint: [-0.01, 0.01, 0.02] }],
      ['Acid Wash', { contrast: 0.42, saturation: 0.35, shadowTint: [-0.04, 0.03, 0.03], highTint: [0.05, 0.05, -0.08] }]
    ]
  ],
  [
    'Natural',
    [
      ['Clean Pop', { contrast: 0.14, saturation: 0.16 }],
      ['Skin Warmth', { temperature: 0.1, tint: 0.05, gamma: 0.95 }],
      ['Forest Walk', { tint: -0.1, saturation: 0.14, contrast: 0.12, temperature: 0.06 }],
      ['Sea Breeze', { temperature: -0.12, saturation: 0.14, gamma: 0.94 }],
      ['Overcast Fix', { exposure: 0.12, temperature: 0.14, contrast: 0.18, saturation: 0.12 }]
    ]
  ],
  [
    'Utility',
    [
      ['Flat to Standard', { contrast: 0.5, saturation: 0.45, exposure: 0.05 }],
      ['Highlight Tamer', { roll: 0.1, gamma: 0.96, contrast: -0.08 }],
      ['Shadow Opener', { gamma: 0.78, contrast: 0.1 }]
    ]
  ]
]

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-')
const grades = new Map<string, Grade>()

export const BUILT_IN_LUTS: LutInfo[] = BUILT_IN.flatMap(([group, looks]) =>
  looks.map(([name, grade]) => {
    const id = `lut:${slug(name)}`
    grades.set(id, grade)
    return { id, name, group }
  })
)

const custom = new Map<string, Lut3D>()
const baked = new Map<string, Lut3D>()

/** Makes an imported LUT available under its id. */
export const registerLut = (id: string, lut: Lut3D): void => void custom.set(id, lut)

/**
 * The table behind a LUT id: `lut:<name>` (built in), `cube:<id>` (imported)
 * or `filter:<id>`. Baked on first use; undefined for an unknown id.
 */
export function lutById(id: string): Lut3D | undefined {
  const own = custom.get(id) ?? baked.get(id)
  if (own) return own
  const grade = id.startsWith('filter:') ? FILTERS.get(id.slice(7))?.grade : grades.get(id)
  if (!grade) return undefined
  const lut = bakeGrade(grade)
  baked.set(id, lut)
  return lut
}

/** The recipe of a built-in LUT, for the CPU fallback's approximation. */
export const lutGrade = (id: string): Grade | undefined => grades.get(id)
