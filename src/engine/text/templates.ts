import type { PropValue } from '@shared/project'
import type { SchemaKey } from '../properties'

/**
 * Title templates: original designs expressed purely as title properties, so
 * every part of a placed title stays editable. Sizes and positions are
 * authored on a 1920×1080 frame and adapted to the sequence when placed.
 */

export type TitleProps = Partial<Record<SchemaKey, PropValue>>

export interface TitleTemplate {
  id: string
  name: string
  category: string
  duration: number
  popular?: boolean
  props: TitleProps
}

type Row = [name: string, text: string, props: TitleProps, extra?: { popular?: boolean; duration?: number }]

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const group = (category: string, duration: number, base: TitleProps, rows: Row[]): TitleTemplate[] =>
  rows.map(([name, text, props, extra]) => ({
    id: `${slug(category)}/${slug(name)}`,
    name,
    category,
    duration: extra?.duration ?? duration,
    popular: extra?.popular,
    props: { wrapWidth: 90, ...base, text, ...props }
  }))

const WHITE = '#FFFFFF'
const TEAL = '#00D1C1'
const CORAL = '#FF5D73'
const SUN = '#FFD23F'
const INK = '#16181D'
const VIOLET = '#7C5CFF'

const basic = group('Basic', 4, { fontSize: 120, bold: true, textColor: WHITE }, [
  ['Title Basic', 'Your Title', { animIn: 'Fade', animOut: 'Fade' }, { popular: true }],
  ['Clean Serif', 'Chapter One', { fontFamily: 'Georgia', bold: false, animIn: 'Fade Up', animOut: 'Fade' }],
  ['Outline Bold', 'OUTLINE', { fontFamily: 'Arial Black', textColor: '#00000000', strokeWidth: 3, strokeColor: WHITE, letterSpacing: 8, animIn: 'Fade' }],
  ['Neon Sign', 'Neon', { textColor: '#E9FFFD', glow: 85, glowColor: TEAL, animLoop: 'Flicker' }, { popular: true }],
  ['Soft Shadow', 'Soft & Simple', { textShadow: true, textShadowBlur: 40, textShadowDistance: 8 }],
  ['Duotone', 'Duotone', { textGradient: true, textColor: '#FF8A5C', textColor2: '#C04DFF', gradientAngle: 20, animIn: 'Pop', animUnit: 'Word' }],
  ['Boxed', 'Boxed Title', { fontSize: 90, textColor: INK, bgBox: true, bgColor: '#FFFFFFF2', bgRadius: 0, animIn: 'Fade' }],
  ['Heading & Line', 'Section Title\na short supporting line', { subStyled: true, subSize: 42, subColor: '#B9BDC7', animIn: 'Fade Up', animUnit: 'Line' }],
  ['Handwritten', 'with love', { fontFamily: 'Segoe Print', bold: false, animIn: 'Typewriter', animInTime: 1.4 }],
  ['Monospace', 'system.ready', { fontFamily: 'Consolas', fontSize: 84, textColor: '#7CFFB2', animIn: 'Typewriter', animInTime: 1.2 }],
  ['Heavy Stack', 'MAKE\nIT\nCOUNT', { fontFamily: 'Impact', bold: false, fontSize: 190, lineHeight: 95, animIn: 'Drop', animUnit: 'Line' }],
  ['Wide Minimal', 'MINIMAL', { fontSize: 64, bold: false, letterSpacing: 46, animIn: 'Blur' }]
])

const lower = group('Lower Thirds', 5, { fontSize: 56, bold: true, textColor: WHITE, textAlign: 'left', posX: -520, posY: 350, subStyled: true, subSize: 62, animInTime: 0.7, wrapWidth: 45 }, [
  ['Slate Bar', 'Alex Rivera\nDirector', { bgBox: true, bgColor: '#16181DE6', bgRadius: 0, decor: 'Left Bar', decorColor: TEAL, decorSize: 14, subColor: '#B9BDC7', animIn: 'Slide Left', animUnit: 'Line', animOut: 'Fade' }, { popular: true }],
  ['Accent Line', 'Priya Shah\nProduct Lead', { decor: 'Underline', decorColor: CORAL, decorSize: 9, animIn: 'Fade Up', animUnit: 'Word', animOut: 'Fade' }, { popular: true }],
  ['Glass Tag', 'On Location\nKyoto, Japan', { bgBox: true, bgColor: '#FFFFFF33', bgRadius: 40, animIn: 'Fade', animUnit: 'Line' }],
  ['Bright Slant', 'SAM OKAFOR\nCreative Coder', { textColor: INK, subColor: '#3A3D45', decor: 'Slant Box', decorColor: SUN, animIn: 'Slide Left', animUnit: 'Line' }],
  ['News Band', 'LIVE REPORT\nMarkets open higher after a quiet weekend', { decor: 'Band', decorColor: '#B3202CF2', posX: -380, posY: 400, subSize: 58, wrapWidth: 60, animIn: 'Slide Left', animUnit: 'Line' }],
  ['Pill Name', 'Jordan Lee', { subStyled: false, decor: 'Pill', decorColor: VIOLET, textAlign: 'center', animIn: 'Pop', animUnit: 'All at once', animOut: 'Pop' }],
  ['Corner Frame', 'Mina Park\nGuest Host', { decor: 'Corners', decorColor: WHITE, decorSize: 7, animIn: 'Fade', animUnit: 'Line' }],
  ['Serif Credit', 'Elena Marchetti\nAuthor of “Tidal”', { fontFamily: 'Georgia', bold: false, subColor: '#E3C88F', animIn: 'Fade Up', animUnit: 'Line' }],
  ['Tech Readout', 'NODE_07\nstatus: online', { fontFamily: 'Consolas', textColor: '#7CFFB2', subColor: '#4FAE7A', decor: 'Brackets', decorColor: '#7CFFB2', decorSize: 6, animIn: 'Scramble' }],
  ['Sports Card', '10  MARTINEZ\nMidfielder', { fontFamily: 'Impact', bold: false, fontSize: 72, subSize: 48, decor: 'Slant Box', decorColor: '#0E5FD8', animIn: 'Slide Left', animUnit: 'All at once' }],
  ['Two Tone', 'Noor Haddad\nArchitect', { textGradient: true, textColor: '#5CE1FF', textColor2: '#A78BFF', gradientAngle: 0, subColor: '#C9CCD6', animIn: 'Blur', animUnit: 'Word' }],
  ['Quiet Corner', 'Filmed in Lisbon', { subStyled: false, fontSize: 38, bold: false, letterSpacing: 3, textShadow: true, posX: -640, posY: 440, animIn: 'Fade', animOut: 'Fade' }]
])

const openers = group('Openers', 5, { fontSize: 190, bold: true, textColor: WHITE, animInTime: 1.4, animOutTime: 0.8 }, [
  ['Big Reveal', 'THE JOURNEY', { fontFamily: 'Arial Black', animIn: 'Zoom In', animOut: 'Fade' }, { popular: true }],
  ['Split Open', 'SUMMER', { letterSpacing: 30, decor: 'Top & Bottom', decorColor: WHITE, decorSize: 3, animIn: 'Stretch' }],
  ['Cinematic Fade', 'Wanderers', { fontFamily: 'Georgia', bold: false, letterSpacing: 18, animIn: 'Blur', animInTime: 2, animOut: 'Blur' }, { popular: true }],
  ['Glitch Entry', 'SIGNAL LOST', { fontFamily: 'Arial Black', fontSize: 160, animIn: 'Glitch', animOut: 'Glitch' }],
  ['Bouncy Start', 'Hello!', { fontFamily: 'Trebuchet MS', fontSize: 240, textColor: SUN, strokeWidth: 8, strokeColor: INK, animIn: 'Bounce' }],
  ['Episode Card', 'The Long Way Home\nEPISODE 3', { fontSize: 130, subStyled: true, subSize: 34, subColor: SUN, animIn: 'Fade Up', animUnit: 'Word' }],
  ['Golden Hour', 'GOLDEN HOUR', { fontFamily: 'Georgia', fontSize: 150, textGradient: true, textColor: '#FFF1C2', textColor2: '#E88B2E', letterSpacing: 12, animIn: 'Fade', animInTime: 2 }],
  ['Retro Wave', 'NIGHT DRIVE', { fontFamily: 'Arial Black', italic: true, fontSize: 150, textGradient: true, textColor: '#FF6FD8', textColor2: '#5B8CFF', glow: 50, glowColor: '#FF3CAC', animIn: 'Slide Left' }],
  ['Decode', 'CLASSIFIED', { fontFamily: 'Consolas', fontSize: 150, textColor: '#9BFFB0', animIn: 'Scramble', animInTime: 1.8 }],
  ['Framed Title', 'Field Notes\nvolume two', { fontFamily: 'Georgia', bold: false, fontSize: 120, subStyled: true, subSize: 40, decor: 'Frame', decorSize: 3, decorColor: WHITE, bgPad: 70, animIn: 'Fade', animUnit: 'Line' }],
  ['Spin In', 'REMIX', { fontFamily: 'Impact', bold: false, fontSize: 260, textColor: CORAL, animIn: 'Spin' }],
  ['Horizon Arc', 'ABOVE THE CLOUDS', { fontSize: 110, textPath: 'Arc', pathBend: 30, letterSpacing: 8, animIn: 'Fade Up' }],
  ['Countdown Style', 'ROUND ONE', { fontFamily: 'Impact', bold: false, fontSize: 230, strokeWidth: 10, strokeColor: '#D7263D', animIn: 'Pop', animUnit: 'Word', animLoop: 'Pulse' }]
])

const subtitles = group('Subtitles', 4, { fontSize: 52, bold: true, textColor: WHITE, posY: 420, wrapWidth: 75 }, [
  ['Caption Default', 'Hello, and welcome back.', { textShadow: true, strokeWidth: 2 }, { popular: true }],
  ['Caption Boxed', 'Let me show you how.', { bold: false, bgBox: true, bgColor: '#000000B3' }],
  ['Karaoke Highlight', 'Sing it loud and sing it clear', { fontSize: 72, karaoke: true, karaokeColor: SUN, strokeWidth: 5 }, { popular: true }],
  ['Yellow Classic', 'Previously, on the island…', { textColor: '#FFE45C', strokeWidth: 3 }],
  ['Clean Thin', 'Some things are better unsaid.', { bold: false, fontSize: 44, letterSpacing: 1, textShadow: true }],
  ['Bold Pop', 'You need to see this', { fontFamily: 'Arial Black', fontSize: 84, strokeWidth: 8, posY: 300, animIn: 'Pop', animUnit: 'Word', animInTime: 0.5 }],
  ['Karaoke Teal', 'Follow along word by word', { fontSize: 64, karaoke: true, karaokeColor: TEAL, bgBox: true, bgColor: '#101216CC', bgRadius: 30 }],
  ['Speaker Label', 'NARRATOR\nIt started with a single letter.', { subStyled: true, fontSize: 34, subSize: 145, textColor: TEAL, textShadow: true }],
  ['White Card', 'Here is the important part.', { textColor: INK, bgBox: true, bgColor: '#FFFFFFF2', bgRadius: 24 }],
  ['Typed Caption', 'searching for answers…', { fontFamily: 'Consolas', bold: false, animIn: 'Typewriter', animInTime: 1.6, bgBox: true, bgColor: '#000000CC', bgRadius: 0 }],
  ['Serif Film', 'We’ll always have the sea.', { fontFamily: 'Georgia', italic: true, bold: false, textShadow: true }]
])

const callouts = group('Callouts', 4, { fontSize: 64, bold: true, textColor: WHITE, wrapWidth: 45, bgPad: 45 }, [
  ['Speech Balloon', 'Wait, what?', { textColor: INK, decor: 'Speech Bubble', decorColor: WHITE, animIn: 'Pop', animUnit: 'All at once', animOut: 'Pop' }, { popular: true }],
  ['Pointer Note', 'Look here', { decor: 'Pointer', decorColor: CORAL, animIn: 'Pop', animUnit: 'All at once', animLoop: 'Float' }],
  ['Pro Tip', 'PRO TIP\nHold Shift to keep it straight', { textColor: SUN, subStyled: true, subSize: 66, bgBox: true, bgColor: '#16181DE6', decor: 'Left Bar', decorColor: SUN, textAlign: 'left', animIn: 'Fade Up', animUnit: 'Line' }],
  ['Warning Strip', 'CAUTION', { fontFamily: 'Impact', bold: false, fontSize: 110, textColor: INK, decor: 'Slant Box', decorColor: '#FFC400', letterSpacing: 8, animIn: 'Stretch', animUnit: 'All at once' }],
  ['Bracket Focus', 'detail', { decor: 'Brackets', decorColor: TEAL, decorSize: 8, bold: false, animIn: 'Fade' }],
  ['Step Number', 'STEP 1\nPreheat the oven', { subStyled: true, textColor: TEAL, subSize: 130, animIn: 'Slide Left', animUnit: 'Line' }],
  ['Price Tag', '$29', { fontFamily: 'Arial Black', fontSize: 130, decor: 'Pill', decorColor: '#1FAE5B', animIn: 'Pop', animLoop: 'Pulse' }],
  ['Fact Box', 'DID YOU KNOW?\nOctopuses have three hearts', { subStyled: true, subSize: 74, fontSize: 56, bgBox: true, bgColor: '#7C5CFFE6', bgRadius: 30, animIn: 'Fade', animUnit: 'Line' }],
  ['Side Lines', 'meanwhile', { italic: true, fontFamily: 'Georgia', bold: false, decor: 'Side Lines', decorColor: WHITE, decorSize: 4, animIn: 'Fade' }],
  ['Quote Card', '“Begin anywhere, but begin.”\nstudio motto', { fontFamily: 'Georgia', italic: true, bold: false, subStyled: true, subSize: 50, subColor: '#E3C88F', wrapWidth: 60, animIn: 'Blur', animUnit: 'Word', animInTime: 1.6 }]
])

const credits = group('End Credits', 10, { fontSize: 56, bold: false, textColor: WHITE, lineHeight: 160 }, [
  ['Rolling Credits', 'Directed by\nYour Name\n\nEdited by\nYour Name\n\nMusic by\nYour Name\n\nWith thanks to\nEveryone who helped', { textScroll: 'Up' }, { popular: true, duration: 12 }],
  ['Thanks Card', 'Thanks for watching', { fontFamily: 'Georgia', fontSize: 120, animIn: 'Fade', animOut: 'Fade' }, { duration: 5 }],
  ['News Crawl', 'Breaking: your story scrolls along here  •  add as much as you like  •  it keeps the pace of the clip', { fontSize: 46, bold: true, wrapWidth: 0, textScroll: 'Left', posY: 470, lineHeight: 120 }],
  ['Cast List', 'CAST\nAda  —  Mina Park\nTheo  —  Sam Okafor\nThe Keeper  —  Elena Marchetti', { subStyled: true, subSize: 80, textColor: SUN, letterSpacing: 2, animIn: 'Fade', animUnit: 'Line', animInTime: 2.5 }, { duration: 7 }],
  ['Serif Roll', 'A film by\nYour Studio\n\nWritten by\nYour Name\n\nPhotography\nYour Name', { fontFamily: 'Georgia', textScroll: 'Up', letterSpacing: 3 }],
  ['The End', 'The End', { fontFamily: 'Palatino Linotype', italic: true, fontSize: 170, animIn: 'Blur', animInTime: 2, animOut: 'Fade', animOutTime: 1.5 }, { duration: 5 }],
  ['See You Next Week', 'See you next week\nnew video every Friday', { bold: true, fontSize: 110, lineHeight: 130, subStyled: true, subSize: 42, subColor: TEAL, animIn: 'Fade Up', animUnit: 'Word' }, { duration: 6 }],
  ['Copyright Line', '© 2026 Your Studio. All rights reserved.', { fontSize: 32, posY: 460, animIn: 'Fade' }, { duration: 4 }]
])

const social = group('Social', 4, { fontSize: 84, bold: true, textColor: WHITE, wrapWidth: 80 }, [
  ['Follow Callout', '@yourhandle', { decor: 'Pill', decorColor: CORAL, animIn: 'Pop', animUnit: 'All at once', animOut: 'Pop' }, { popular: true }],
  ['Subscribe Pop', 'Subscribe!', { bgBox: true, bgColor: '#F03A47', bgRadius: 30, animIn: 'Bounce', animUnit: 'All at once', animLoop: 'Pulse' }, { popular: true }],
  ['Hot Take', 'WAIT FOR IT', { fontFamily: 'Arial Black', strokeWidth: 9, textColor: SUN, animLoop: 'Shake' }],
  ['Swipe Up', 'swipe up', { posY: 400, letterSpacing: 6, animLoop: 'Float', textShadow: true }],
  ['Link Below', 'Link in description', { fontSize: 64, textColor: INK, decor: 'Pointer', decorColor: SUN, posY: 300, animIn: 'Pop', animUnit: 'All at once' }],
  ['Rainbow Wave', 'SO HAPPY', { fontFamily: 'Arial Black', fontSize: 150, textColor: CORAL, strokeWidth: 6, strokeColor: WHITE, animLoop: 'Rainbow' }],
  ['Mood Text', 'that feeling when…', { fontFamily: 'Trebuchet MS', fontSize: 70, strokeWidth: 5, posY: -380 }],
  ['Giveaway', 'GIVEAWAY\nends Sunday', { fontFamily: 'Impact', bold: false, fontSize: 200, subStyled: true, subSize: 38, textGradient: true, textColor: '#FFE14D', textColor2: '#FF7A2F', strokeWidth: 8, animIn: 'Drop' }],
  ['Part Two', 'PART 2', { bgBox: true, bgColor: TEAL, textColor: INK, bgRadius: 12, rotation: -5, animIn: 'Spin', animUnit: 'All at once' }],
  ['Poll Question', 'This or that?\ncomment below', { fontSize: 120, subStyled: true, subSize: 46, subColor: SUN, animIn: 'Bounce', animUnit: 'Word' }],
  ['Wavy Vibes', 'good vibes only', { fontFamily: 'Comic Sans MS', textPath: 'Wave', pathBend: 35, textColor: '#FFB3E6', animLoop: 'Wave', fontSize: 110 }],
  ['Story Location', 'Rooftop Café', { fontSize: 54, bgBox: true, bgColor: '#FFFFFFE6', textColor: VIOLET, bgRadius: 24, posY: 330, animIn: 'Fade Up', animUnit: 'All at once' }]
])

const paths = group('Curved Text', 4, { fontSize: 90, bold: true, textColor: WHITE, wrapWidth: 0 }, [
  ['Rainbow Arc', 'OVER THE RAINBOW', { textPath: 'Arc', pathBend: 55, textGradient: true, textColor: '#FF7A7A', textColor2: '#6FA8FF', gradientAngle: 0, animIn: 'Pop' }, { popular: true }],
  ['Smile Curve', 'have a great day', { textPath: 'Arc Down', pathBend: 35, fontFamily: 'Trebuchet MS', textColor: SUN, animIn: 'Fade Up' }],
  ['Badge Ring', 'ORIGINAL QUALITY • SINCE TODAY • ', { textPath: 'Circle', fontSize: 62, letterSpacing: 4, animIn: 'Fade' }],
  ['Ocean Swell', 'ride the next big wave', { textPath: 'Wave', pathBend: 45, textColor: '#8FE3FF', animLoop: 'Wave' }],
  ['Vintage Arch', 'THE GRAND CINEMA', { textPath: 'Arc', pathBend: 25, fontFamily: 'Georgia', textColor: '#F2D7A0', letterSpacing: 10, animIn: 'Fade', animInTime: 1.5 }]
])

export const TITLE_TEMPLATES: TitleTemplate[] = [...basic, ...lower, ...openers, ...subtitles, ...callouts, ...social, ...credits, ...paths]
const byId = new Map(TITLE_TEMPLATES.map((t) => [t.id, t]))
export const titleTemplate = (id: string | undefined): TitleTemplate | undefined => byId.get(id ?? '')

const SCALED: SchemaKey[] = ['fontSize', 'letterSpacing', 'strokeWidth']

/** A template's properties adapted from its 1920×1080 design to a `W`×`H` sequence. */
export function fitTemplate(props: TitleProps, W: number, H: number): TitleProps {
  // Tall frames get relatively larger text than a plain fit would give; wrapping handles the rest.
  const k = Math.min(W / 1920, H / 1080) * (H > W ? 1.3 : 1)
  const out: TitleProps = { ...props }
  for (const key of SCALED) if (typeof out[key] === 'number') out[key] = Math.round((out[key] as number) * k * 10) / 10
  if (typeof out.posX === 'number') out.posX = Math.round((out.posX * W) / 1920)
  if (typeof out.posY === 'number') out.posY = Math.round((out.posY * H) / 1080)
  return out
}
