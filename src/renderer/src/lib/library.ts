import { EFFECTS as EFFECT_MODULES, FILTERS as FILTER_MODULES, TRANSITIONS as TRANSITION_MODULES } from '@engine/effects/registry'
import type { PresetModule } from '@engine/effects/types'
import { TITLE_TEMPLATES } from '@engine/text/templates'
import { STICKERS as STICKER_ART } from '@renderer/lib/stickers'
import { STOCK as STOCK_ITEMS } from './stock'
import { PROJECT_TEMPLATES, templateDuration } from './templates'

/**
 * Everything the library panel lists. Effects, transitions and filters come
 * from the preset registry (src/engine/effects), stock backgrounds are drawn
 * (stock.ts) and music is composed by the app. All names and presets are original to FilmFlora.
 */

export type LibraryTabId =
  | 'media'
  | 'stock'
  | 'audio'
  | 'titles'
  | 'subtitles'
  | 'transitions'
  | 'effects'
  | 'filters'
  | 'stickers'
  | 'templates'
  | 'ai'

export type LibraryItemKind = 'video' | 'image' | 'audio' | 'title' | 'sticker' | 'transition' | 'effect' | 'filter' | 'template' | 'ai'

export interface LibraryItem {
  id: string
  tab: LibraryTabId
  category: string
  name: string
  kind: LibraryItemKind
  hue: number
  hue2: number
  duration?: number
  popular?: boolean
  /** Registry id of an effect, transition, filter, title template or project template. */
  presetId?: string
  /** Sticker id, stock background (`stock:<id>`) or AI tool icon id. */
  glyph?: string
  /** AI tool description. */
  text?: string
  aspect?: string
}

export const LIBRARY_TABS: { id: LibraryTabId; label: string }[] = [
  { id: 'media', label: 'Media' },
  { id: 'stock', label: 'Stock Media' },
  { id: 'audio', label: 'Audio' },
  { id: 'titles', label: 'Titles' },
  { id: 'subtitles', label: 'Subtitles' },
  { id: 'transitions', label: 'Transitions' },
  { id: 'effects', label: 'Effects' },
  { id: 'filters', label: 'Filters' },
  { id: 'stickers', label: 'Stickers' },
  { id: 'templates', label: 'Templates' },
  { id: 'ai', label: 'AI Tools' }
]

let counter = 0
const hueOf = (name: string): number => {
  let h = 0
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360
  return h
}
function item(tab: LibraryTabId, category: string, name: string, kind: LibraryItemKind, extra: Partial<LibraryItem> = {}): LibraryItem {
  const hue = extra.hue ?? hueOf(name)
  return { id: `${tab}-${++counter}`, tab, category, name, kind, hue, hue2: (hue + 50) % 360, ...extra }
}

// ---------------------------------------------------------------- Stock media
const STOCK: LibraryItem[] = STOCK_ITEMS.map((x) => ({
  ...item('stock', x.category, x.name, x.kind, { duration: x.duration, popular: x.popular, glyph: `stock:${x.id}` }),
  id: `stock:${x.id}`
}))

// ---------------------------------------------------------------- Audio
const AUDIO: LibraryItem[] = [
  ...['Bright Horizons', 'Pocket Full of Sun', 'Sprint Mode', 'Feel the Lift'].map((n, i) =>
    item('audio', 'Upbeat', n, 'audio', { duration: 120 + i * 17, popular: i < 2 })
  ),
  ...['Lo-Fi Window', 'Late Train', 'Paper Clouds'].map((n, i) => item('audio', 'Chill', n, 'audio', { duration: 140 + i * 11 })),
  ...['Rising Titan', 'Last Light', 'Orbit Fall'].map((n, i) => item('audio', 'Cinematic', n, 'audio', { duration: 160 + i * 9, popular: i === 0 })),
  ...['Clean Slate', 'Forward Motion', 'Quarterly'].map((n, i) => item('audio', 'Corporate', n, 'audio', { duration: 100 + i * 13 })),
  ...['Air Whoosh', 'Fast Swipe', 'Reverse Swell'].map((n) => item('audio', 'Whoosh', n, 'audio', { duration: 2 })),
  ...['Deep Hit', 'Metal Clang', 'Cinematic Boom'].map((n) => item('audio', 'Impact', n, 'audio', { duration: 3 })),
  ...['Soft Click', 'Notification Pop', 'Typing Burst'].map((n) => item('audio', 'UI Sounds', n, 'audio', { duration: 1 })),
  ...['Forest Birds', 'Light Rain', 'Ocean Waves'].map((n) => item('audio', 'Nature', n, 'audio', { duration: 30 }))
]

// ---------------------------------------------------------------- Titles
const TITLES: LibraryItem[] = TITLE_TEMPLATES.map((t) => ({
  ...item('titles', t.category, t.name, 'title', { popular: t.popular, duration: t.duration }),
  id: `titles:${t.id}`,
  presetId: t.id
}))

// ---------------------------------------------------------------- Effects, transitions and filters
const CATEGORY_ORDER = {
  transitions: ['Basic', 'Slide', 'Wipe', 'Zoom', 'Spin', '3D', 'Blur', 'Glitch', 'Light Leak', 'Shape', 'Warp', 'Page Curl', 'Split', 'Film Burn'],
  effects: ['Blur', 'Glitch', 'Retro', 'Light', 'Light Leaks', 'Shake', 'Distortion', 'Overlay', 'Lens', 'Stylize', 'Privacy'],
  filters: ['Cinematic', 'Vintage', 'Black & White', 'Warm', 'Cool', 'Vivid', 'Matte']
} as const

/** Library cards of one registry: known categories first in their usual order, new ones after; popular presets lead. */
function presets(tab: keyof typeof CATEGORY_ORDER, modules: Map<string, PresetModule>): LibraryItem[] {
  const order = CATEGORY_ORDER[tab] as readonly string[]
  const rank = (m: PresetModule) => (order.indexOf(m.category) + 1 || order.length + 1) * 2 - (m.popular ? 1 : 0)
  return [...modules.values()]
    .sort((a, b) => rank(a) - rank(b) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name))
    .map((m) => ({ ...item(tab, m.category, m.name, m.kind, { popular: m.popular }), id: `${tab}:${m.id}`, presetId: m.id }))
}
const TRANSITIONS = presets('transitions', TRANSITION_MODULES)
const EFFECTS = presets('effects', EFFECT_MODULES)
const FILTERS = presets('filters', FILTER_MODULES)

// ---------------------------------------------------------------- Stickers
const STICKERS: LibraryItem[] = STICKER_ART.map((a) => ({
  ...item('stickers', a.category, a.name, 'sticker', { glyph: a.id, duration: 4, popular: a.popular }),
  id: `stickers:${a.id}`
}))

// ---------------------------------------------------------------- Templates
const TEMPLATES: LibraryItem[] = PROJECT_TEMPLATES.map((x) => ({
  ...item('templates', x.category, x.name, 'template', { aspect: x.aspect, popular: x.popular, duration: templateDuration(x) }),
  id: `templates:${x.id}`,
  presetId: x.id
}))

// ---------------------------------------------------------------- AI tools
const AI: LibraryItem[] = [
  item('ai', 'Video', 'AI Background Removal', 'ai', { glyph: 'portrait', text: 'Cut people out of any background — no green screen.', popular: true }),
  item('ai', 'Video', 'Smart Cutout', 'ai', { glyph: 'cutout', text: 'Brush over an object to mask it across the clip.' }),
  item('ai', 'Video', 'Scene Detection', 'ai', { glyph: 'scene', text: 'Split long footage automatically at every scene change.' }),
  item('ai', 'Video', 'Auto Reframe', 'ai', { glyph: 'reframe', text: 'Keep the subject centered when changing aspect ratio.' }),
  item('ai', 'Video', 'Auto Highlight', 'ai', { glyph: 'highlight', text: 'Pick the best moments and build a highlight reel.' }),
  item('ai', 'Text', 'Auto Captions', 'ai', { glyph: 'captions', text: 'Transcribe speech into styled, timed captions.', popular: true }),
  item('ai', 'Text', 'Text to Speech', 'ai', { glyph: 'tts', text: 'Turn any title into a natural voiceover.' }),
  item('ai', 'Audio', 'Silence Detection', 'ai', { glyph: 'silence', text: 'Find and remove pauses and dead air.', popular: true }),
  item('ai', 'Audio', 'AI Audio Denoise', 'ai', { glyph: 'denoise', text: 'Remove hum, hiss and background noise from voice.' }),
  item('ai', 'Audio', 'Beat Detection', 'ai', { glyph: 'beat', text: 'Mark every beat of the music for rhythmic cuts.' })
]

export const LIBRARY_ITEMS: LibraryItem[] = [...STOCK, ...AUDIO, ...TITLES, ...TRANSITIONS, ...EFFECTS, ...FILTERS, ...STICKERS, ...TEMPLATES, ...AI]

const uniq = (list: string[]): string[] => Array.from(new Set(list))
const categoriesOf = (tab: LibraryTabId): string[] => uniq(LIBRARY_ITEMS.filter((i) => i.tab === tab).map((i) => i.category))

/** Sidebar categories per tab. "Popular" / "All" are virtual categories. */
export const LIBRARY_CATEGORIES: Record<LibraryTabId, string[]> = {
  media: ['Project Media', 'Video', 'Audio', 'Images'],
  subtitles: [],
  stock: ['Popular', ...categoriesOf('stock')],
  audio: ['Popular', ...categoriesOf('audio')],
  titles: ['Popular', ...categoriesOf('titles')],
  transitions: ['Popular', ...categoriesOf('transitions')],
  effects: ['Popular', ...categoriesOf('effects')],
  filters: ['Popular', ...categoriesOf('filters')],
  stickers: ['Popular', 'Imported', ...categoriesOf('stickers')],
  templates: ['Popular', ...categoriesOf('templates')],
  ai: ['All', ...categoriesOf('ai')]
}
