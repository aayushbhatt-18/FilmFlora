import { ASPECT_PRESETS, type AspectRatioId, type Clip, type PropValue, type Sequence } from '@shared/project'
import { EFFECTS, FILTERS, TRANSITIONS } from '@engine/effects/registry'
import { newId } from '@engine/ids'
import { fitTemplate, TITLE_TEMPLATES } from '@engine/text/templates'
import { makeClip, makeTrack } from './clips'
import { STOCK } from './stock'

/**
 * Project templates: a finished timeline with titles, transitions and music,
 * and empty places for the user's own pictures and videos.
 */

interface Slot {
  /** Seconds. */
  d: number
  /** Start; by default right after the previous place on the same layer. */
  at?: number
  /** 0 = main picture, 1 = on top of it. */
  layer?: 0 | 1
  /** Transition, effect and filter ids. */
  tr?: string
  fx?: string
  filter?: string
  /** A slow zoom over the whole clip. */
  zoom?: 'in' | 'out'
  props?: Record<string, PropValue>
}
export interface ProjectTemplate {
  id: string
  name: string
  category: string
  aspect: Exclude<AspectRatioId, 'custom'>
  popular?: boolean
  about: string
  slots: Slot[]
  /** Title template by name, with its own text; `dy` moves it (fraction of the height). */
  titles: { name: string; text?: string; at: number; d: number; dy?: number }[]
  /** Stock pictures behind everything. */
  back?: { name: string; at: number; d: number }[]
  /** A sound of the audio library. */
  music: string
}

/** A rounded picture. */
const ROUND = { maskShape: 'rectangle', maskW: 100, maskH: 100, maskRound: 8 }
const z = (d: number, tr?: string, zoom: 'in' | 'out' = 'in', more: Partial<Slot> = {}): Slot => ({ d, tr, zoom, ...more })
const t = (id: string, name: string, category: string, aspect: ProjectTemplate['aspect'], about: string, rest: Omit<ProjectTemplate, 'id' | 'name' | 'category' | 'aspect' | 'about'>): ProjectTemplate => ({ id, name, category, aspect, about, ...rest })

export const PROJECT_TEMPLATES: ProjectTemplate[] = [
  t('travel-diary', 'Travel Diary', 'Vlog', '16:9', 'Golden shots, soft dissolves and place names', {
    popular: true,
    slots: [z(4, undefined, 'in', { filter: 'golden-hour' }), z(3, 'cross-dissolve', 'out', { filter: 'golden-hour' }), z(3, 'push-left', 'in', { filter: 'golden-hour' }), z(3, 'cross-dissolve', 'out', { filter: 'golden-hour' }), z(4, 'zoom-blur', 'in', { filter: 'golden-hour' })],
    titles: [
      { name: 'Cinematic Fade', text: 'Travel Diary', at: 0.4, d: 3.4 },
      { name: 'Quiet Corner', text: 'Day one', at: 4.4, d: 2.4 },
      { name: 'Quiet Corner', text: 'Day two', at: 10.4, d: 2.4 },
      { name: 'Thanks Card', text: 'Until next time', at: 13.6, d: 3 }
    ],
    music: 'Bright Horizons'
  }),
  t('weekend-recap', 'Weekend Recap', 'Vlog', '16:9', 'Six quick shots with playful cuts', {
    slots: [z(2.5), z(2, 'spin-out'), z(2, 'push-up', 'out'), z(2, 'whirl'), z(2, 'elastic-slide', 'out'), z(3, 'heart-iris')],
    titles: [
      { name: 'Bouncy Start', text: 'Weekend!', at: 0.2, d: 2.1 },
      { name: 'Story Location', text: 'Best part', at: 6.7, d: 1.8 },
      { name: 'The End', text: 'See you Monday', at: 11, d: 2.4 }
    ],
    music: 'Pocket Full of Sun'
  }),
  t('daily-vlog-intro', 'Daily Vlog Intro', 'Vlog', '16:9', 'A fast opener with your name and episode', {
    slots: [z(1.2), z(1.2, 'directional-blur', 'out'), z(1.2, 'directional-blur'), z(3.4, 'punch-in')],
    titles: [
      { name: 'Episode Card', text: 'My Daily Vlog\nEPISODE 1', at: 3.7, d: 3.1 }
    ],
    music: 'Feel the Lift'
  }),
  t('quick-tips-reel', 'Quick Tips Reel', 'Social', '9:16', 'Three numbered tips for an upright video', {
    slots: [z(2.5), z(3, 'push-up'), z(3, 'push-up'), z(3, 'push-up'), z(2.5, 'fade-to-white')],
    titles: [
      { name: 'Hot Take', text: '3 QUICK TIPS', at: 0.2, d: 2.2 },
      { name: 'Step Number', text: 'TIP 1\nSay it in a few words', at: 2.8, d: 2.5, dy: 0.25 },
      { name: 'Step Number', text: 'TIP 2\nShow, don’t tell', at: 5.8, d: 2.5, dy: 0.25 },
      { name: 'Step Number', text: 'TIP 3\nEnd with a smile', at: 8.8, d: 2.5, dy: 0.25 },
      { name: 'Follow Callout', text: '@yourhandle', at: 11.7, d: 2.1 }
    ],
    music: 'Sprint Mode'
  }),
  t('before-after', 'Before / After', 'Social', '9:16', 'Two pictures and a wipe between them', {
    slots: [z(4), z(4.5, 'linear-wipe', 'out')],
    titles: [
      { name: 'Part Two', text: 'BEFORE', at: 0.4, d: 2.9, dy: -0.32 },
      { name: 'Part Two', text: 'AFTER', at: 4.9, d: 3.2, dy: -0.32 }
    ],
    music: 'Clean Slate'
  }),
  t('product-drop', 'Product Drop', 'Social', '9:16', 'A punchy launch with a price tag', {
    popular: true,
    slots: [z(1.5, undefined, 'in', { fx: 'camera-jolt' }), z(1.5, 'rgb-tear'), z(2.5, 'zoom-blur', 'out'), z(3, 'amber-flash')],
    titles: [
      { name: 'Big Reveal', text: 'NEW IN', at: 0.2, d: 1.3 },
      { name: 'Price Tag', text: '$29', at: 3.5, d: 2, dy: 0.28 },
      { name: 'Subscribe Pop', text: 'Shop now', at: 6, d: 2.3, dy: 0.3 }
    ],
    music: 'Forward Motion'
  }),
  t('memory-lane', 'Memory Lane', 'Slideshow', '16:9', 'Eight photos with a faded film look', {
    slots: [0, 1, 2, 3, 4, 5, 6, 7].map((i) => z(3, i === 0 ? undefined : i % 2 ? 'cross-dissolve' : 'soft-blur', i % 2 ? 'out' : 'in', { filter: 'faded-film' })),
    titles: [
      { name: 'Golden Hour', text: 'Memory Lane', at: 0.3, d: 2.6 },
      { name: 'The End', text: 'Thank you', at: 21.4, d: 2.5 }
    ],
    music: 'Paper Clouds'
  }),
  t('photo-grid-story', 'Photo Grid Story', 'Slideshow', '16:9', 'Two pictures side by side, then one large one', {
    slots: [
      { d: 4, at: 0, props: { scale: 48, posX: -480, ...ROUND } },
      { d: 3.5, at: 0.5, layer: 1, props: { scale: 48, posX: 480, ...ROUND } },
      z(3, 'quad-split'),
      { d: 4, at: 7, props: { scale: 48, posX: -480, ...ROUND }, tr: 'cross-dissolve' },
      { d: 3.5, at: 7.5, layer: 1, props: { scale: 48, posX: 480, ...ROUND } }
    ],
    back: [{ name: 'Soft Gradient Flow', at: 0, d: 11 }],
    titles: [{ name: 'Framed Title', text: 'Our Story\nin pictures', at: 4.3, d: 2.5 }],
    music: 'Lo-Fi Window'
  }),
  t('logo-sting', 'Logo Sting', 'Intro', '16:9', 'Your logo over neon, with a hit', {
    slots: [{ d: 4, at: 0, layer: 1, props: { scale: 45, motionIn: 'Zoom In', motionOut: 'Fade' }, fx: 'soft-glow' }],
    back: [{ name: 'Neon Grid Loop', at: 0, d: 4 }],
    titles: [{ name: 'Link Below', text: 'yourwebsite.com', at: 1.4, d: 2.4, dy: 0.34 }],
    music: 'Cinematic Boom'
  }),
  t('glitch-opener', 'Glitch Opener', 'Intro', '16:9', 'Broken signal, then your title', {
    slots: [z(0.9, undefined, 'in', { fx: 'signal-tear' }), z(0.9, 'signal-break', 'out', { fx: 'rgb-drift' }), z(3.4, 'data-burst', 'in', { fx: 'crt-monitor' })],
    titles: [{ name: 'Glitch Entry', text: 'YOUR TITLE', at: 1.9, d: 3.1 }],
    music: 'Rising Titan'
  }),
  t('minimal-intro', 'Minimal Intro', 'Intro', '16:9', 'One calm shot and a clean title', {
    slots: [z(5, undefined, 'in', { filter: 'soft-matte' })],
    titles: [{ name: 'Split Open', text: 'TITLE', at: 0.5, d: 4 }],
    music: 'Late Train'
  }),
  t('quarterly-update', 'Quarterly Update', 'Business', '1:1', 'Three results with captions', {
    slots: [z(3), z(3.5, 'slide-over', 'out'), z(3.5, 'slide-over'), z(3.5, 'slide-over', 'out')],
    titles: [
      { name: 'Framed Title', text: 'Quarterly Update\nyour company', at: 0.3, d: 2.4 },
      { name: 'Fact Box', text: 'REVENUE\nUp 24% on last year', at: 3.5, d: 2.8, dy: 0.2 },
      { name: 'Fact Box', text: 'CUSTOMERS\n1,200 new this quarter', at: 7, d: 2.8, dy: 0.2 },
      { name: 'Fact Box', text: 'NEXT\nWhat we do from here', at: 10.5, d: 2.8, dy: 0.2 }
    ],
    music: 'Quarterly'
  }),
  t('team-spotlight', 'Team Spotlight', 'Business', '1:1', 'Introduce three people by name', {
    slots: [z(3.5), z(3.5, 'card-flip', 'out'), z(3.5, 'card-flip')],
    titles: [
      { name: 'Slate Bar', text: 'First Name\nRole', at: 0.5, d: 2.7 },
      { name: 'Slate Bar', text: 'Second Name\nRole', at: 4, d: 2.7 },
      { name: 'Slate Bar', text: 'Third Name\nRole', at: 7.5, d: 2.7 }
    ],
    music: 'Clean Slate'
  })
]

export const projectTemplate = (id: string | undefined): ProjectTemplate | undefined => PROJECT_TEMPLATES.find((x) => x.id === id)

export const titleNamed = (name: string) => TITLE_TEMPLATES.find((x) => x.name === name)

const kf = (a: number, b: number, d: number) => [
  { id: newId('kf'), t: 0, v: a, easing: 'easeInOut' as const },
  { id: newId('kf'), t: d, v: b, easing: 'linear' as const }
]

export const templateDuration = (p: ProjectTemplate): number => buildTemplate(p).clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0)

/** A template's timeline, without its music. */
export function buildTemplate(p: ProjectTemplate): Sequence {
  const { width: W, height: H } = ASPECT_PRESETS[p.aspect]
  const top = makeTrack('video', 1, 'Titles')
  const upper = makeTrack('video', 1, 'Overlay')
  const main = makeTrack('video', 1, 'Main')
  const behind = makeTrack('video', 1, 'Background')
  const music = makeTrack('audio', 1, 'Music')
  const ends = { 0: 0, 1: 0 }
  const clips: Clip[] = []
  p.slots.forEach((s, i) => {
    const layer = s.layer ?? 0
    const start = s.at ?? ends[layer]
    ends[layer] = start + s.d
    const base = Number(s.props?.scale ?? 100)
    clips.push(
      makeClip({
        trackId: (layer ? upper : main).id,
        kind: 'image',
        name: `Place ${i + 1}`,
        placeholder: i + 1,
        start,
        duration: s.d,
        hue: 210,
        props: { ...s.props },
        keyframes: s.zoom ? { scale: s.zoom === 'in' ? kf(base, base * 1.12, s.d) : kf(base * 1.12, base, s.d) } : {},
        transitionIn: s.tr ? { presetId: s.tr, name: TRANSITIONS.get(s.tr)?.name ?? s.tr, duration: Math.min(0.6, s.d / 3) } : undefined,
        effects: [
          ...(s.filter ? [{ presetId: s.filter, name: FILTERS.get(s.filter)?.name ?? s.filter, category: 'filter' as const }] : []),
          ...(s.fx ? [{ presetId: s.fx, name: EFFECTS.get(s.fx)?.name ?? s.fx, category: 'effect' as const }] : [])
        ]
      })
    )
  })
  for (const b of p.back ?? []) {
    const item = STOCK.find((x) => x.name === b.name)
    if (item) clips.push(makeClip({ trackId: behind.id, kind: item.kind, name: item.name, glyph: `stock:${item.id}`, start: b.at, duration: b.d, hue: 250 }))
  }
  for (const x of p.titles) {
    const title = titleNamed(x.name)
    if (!title) continue
    const props = fitTemplate(title.props, W, H) as Record<string, PropValue>
    clips.push(makeClip({ trackId: top.id, kind: 'title', name: title.name, start: x.at, duration: x.d, hue: 275, props: { ...props, ...(x.text ? { text: x.text } : {}), ...(x.dy !== undefined ? { posY: Math.round(x.dy * H) } : {}) } }))
  }
  const used = new Set(clips.map((c) => c.trackId))
  return {
    id: newId('seq'),
    name: 'Main Sequence',
    fps: 30,
    resolution: { width: W, height: H },
    aspect: p.aspect,
    tracks: [top, upper, main, behind, music].filter((x) => x === music || used.has(x.id)),
    clips,
    markers: []
  }
}

/** The empty places of a timeline, in the order the template fills them. */
export const placeholders = (seq: Pick<Sequence, 'clips'>): Clip[] => seq.clips.filter((c) => c.placeholder !== undefined).sort((a, b) => a.placeholder! - b.placeholder!)
