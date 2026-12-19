import { prefs } from '@renderer/lib/prefs'
import { COLUMNS, STRINGS } from './strings'

/** Texts by language. A language's table is made when it is first used. */
const tables = new Map<string, Map<string, string>>()
function table(language: string): Map<string, string> | null {
  const col = (COLUMNS as readonly string[]).indexOf(language)
  if (col < 0) return null
  let t = tables.get(language)
  if (!t) {
    t = new Map(
      STRINGS.trim()
        .split('\n')
        .map((row) => row.split('|'))
        .map((c): [string, string] => [c[0], c[col + 1]])
    )
    tables.set(language, t)
  }
  return t
}

/** The text in the chosen language; texts without a translation stay as they are. */
export function tr(text: string): string {
  const t = table(prefs().language)
  if (!t) return text
  const core = text.trim()
  const hit = t.get(core)
  return hit ? text.replace(core, () => hit) : text
}

const ATTRIBUTES = ['title', 'aria-label', 'placeholder', 'alt'] as const

/**
 * Translates what an element shows. Called for every element by the JSX
 * runtime next to this file, so components just contain English text.
 * `translate="no"` (HTML's own attribute) keeps names and the like as written.
 */
export function translateProps(type: unknown, props: Record<string, unknown>): Record<string, unknown> {
  if (prefs().language === 'en' || props.translate === 'no') return props
  let out = props
  const set = (k: string, v: unknown) => {
    if (v === props[k]) return
    if (out === props) out = { ...props }
    out[k] = v
  }
  const c = props.children
  if (typeof c === 'string') set('children', tr(c))
  else if (Array.isArray(c) && c.some((x) => typeof x === 'string')) set('children', c.map((x) => (typeof x === 'string' ? tr(x) : x)))
  if (typeof type === 'string') for (const a of ATTRIBUTES) if (typeof props[a] === 'string') set(a, tr(props[a]))
  return out
}
