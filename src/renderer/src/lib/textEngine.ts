import type { Clip } from '@shared/project'
import { getBool, getNum, getStr } from '@engine/properties'
import { activeWord, applyTextLoop, applyTextPreset, restState, staggered } from '@engine/text/animation'

/**
 * Lays out and draws titles with Canvas 2D: wrapping, a styled second line,
 * gradients, stroke, shadow, glow, background box and decorations, text on a
 * path, and per-character/word/line animation.
 *
 * A still line on no path is drawn with one fillText call so shaping,
 * kerning and joined scripts are exactly what the font intends; only moving
 * or bent text is broken up, by grapheme (so emoji and combining marks stay
 * whole) and never inside right-to-left lines, whose letters join.
 */

let measureCtx: CanvasRenderingContext2D | null = null
const measurer = (): CanvasRenderingContext2D => (measureCtx ??= document.createElement('canvas').getContext('2d')!)

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
const wordsOf = new Intl.Segmenter(undefined, { granularity: 'word' })
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/

interface Line {
  text: string
  font: string
  size: number
  /** Left edge and vertical centre relative to the text block's centre. */
  x: number
  y: number
  w: number
  sub: boolean
}

/** One piece that moves on its own. Coordinates are its centre. */
interface Unit {
  text: string
  line: Line
  word: number
  x: number
  y: number
  w: number
  rot: number
}

export interface TitleLayout {
  lines: Line[]
  /** Box around the text (including padding), centred on the clip's position. */
  w: number
  h: number
  pad: number
  size: number
  /** Offset from the box centre to the text block's centre (text on a path). */
  oy: number
}

const fontOf = (clip: Clip, size: number) => `${getBool(clip, 'italic') ? 'italic ' : ''}${getBool(clip, 'bold') ? 700 : 400} ${size}px "${getStr(clip, 'fontFamily')}", sans-serif`

function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  if (ctx.measureText(text).width <= max) return [text]
  const out: string[] = []
  let line = ''
  // Word segments also break scripts written without spaces.
  for (const { segment } of wordsOf.segment(text)) {
    if (line.trim() && segment.trim() && ctx.measureText((line + segment).trimEnd()).width > max) {
      out.push(line.trimEnd())
      line = segment
    } else line += segment
  }
  if (line.trim() || out.length === 0) out.push(line.trimEnd())
  return out
}

const layouts = new WeakMap<Clip, { W: number; layout: TitleLayout }>()

/** Lays out a title for a frame `W` pixels wide (the wrap width is a share of it). */
export function titleLayout(clip: Clip, W: number): TitleLayout {
  const hit = layouts.get(clip)
  if (hit && hit.W === W) return hit.layout
  const ctx = measurer()
  const size = getNum(clip, 'fontSize')
  ctx.letterSpacing = `${getNum(clip, 'letterSpacing')}px`
  const subStyled = getBool(clip, 'subStyled')
  const subSize = subStyled ? (size * getNum(clip, 'subSize')) / 100 : size
  const max = (getNum(clip, 'wrapWidth') / 100) * W
  const leading = getNum(clip, 'lineHeight') / 100
  const lines: Line[] = []
  getStr(clip, 'text')
    .split('\n')
    .forEach((raw, n) => {
      const s = n === 0 ? size : subSize
      const font = fontOf(clip, s)
      ctx.font = font
      for (const text of max > 0 ? wrap(ctx, raw, max) : [raw]) lines.push({ text, font, size: s, x: 0, y: 0, w: ctx.measureText(text).width, sub: n > 0 && subStyled })
    })
  const textW = Math.max(...lines.map((l) => l.w), size * 0.5)
  const textH = lines.reduce((a, l) => a + l.size * leading, 0)
  const align = getStr(clip, 'textAlign')
  let y = -textH / 2
  for (const l of lines) {
    l.x = align === 'left' ? -textW / 2 : align === 'right' ? textW / 2 - l.w : -l.w / 2
    l.y = y + (l.size * leading) / 2
    y += l.size * leading
  }
  const pad = (size * getNum(clip, 'bgPad')) / 100
  let layout: TitleLayout = { lines, w: textW + pad * 2, h: textH + pad, pad, size, oy: 0 }
  if (getStr(clip, 'textPath') !== 'None') {
    // The box must contain the bent text.
    let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]
    for (const u of unitsOf(clip, layout, 'Character')) {
      const r = u.line.size * 0.6
      x0 = Math.min(x0, u.x - r)
      x1 = Math.max(x1, u.x + r)
      y0 = Math.min(y0, u.y - r)
      y1 = Math.max(y1, u.y + r)
    }
    if (Number.isFinite(x0)) layout = { ...layout, w: Math.max(-x0, x1) * 2 + pad * 2, h: y1 - y0 + pad, oy: -(y0 + y1) / 2 }
  }
  layouts.set(clip, { W, layout })
  return layout
}

/** Bends a point of the straight layout onto the clip's path. */
function bend(path: string, amount: number, total: number, size: number, x: number, y: number): { x: number; y: number; rot: number } {
  if (path === 'None') return { x, y, rot: 0 }
  if (path === 'Wave') {
    const A = amount * size * 1.6
    const k = (Math.PI * 2 * Math.max(1, Math.round(total / (size * 9)))) / Math.max(total, 1)
    const rot = Math.atan(A * k * Math.cos(k * x))
    return { x: x - Math.sin(rot) * y, y: A * Math.sin(k * x) + Math.cos(rot) * y, rot }
  }
  const theta = path === 'Circle' ? Math.PI * 1.9 : Math.max(0.02, amount) * Math.PI * 1.6
  const R = Math.max(total, size) / theta
  const a = x / R
  if (path === 'Arc Down') return { x: Math.sin(a) * (R + y), y: Math.cos(a) * (R + y) - R, rot: -a }
  return { x: Math.sin(a) * (R - y), y: R - Math.cos(a) * (R - y), rot: a }
}

/** Splits the laid-out text into the pieces that move on their own. */
function unitsOf(clip: Clip, l: TitleLayout, by: string): Unit[] {
  const ctx = measurer()
  ctx.letterSpacing = `${getNum(clip, 'letterSpacing')}px`
  const path = getStr(clip, 'textPath')
  const amount = getNum(clip, 'pathBend') / 100
  const total = Math.max(...l.lines.map((x) => x.w), 1)
  const out: Unit[] = []
  let word = -1
  for (const line of l.lines) {
    const push = (text: string, from: number, to: number) => {
      const b = bend(path, amount, total, l.size, line.x + (from + to) / 2, line.y)
      out.push({ text, line, word, x: b.x, y: b.y, w: to - from, rot: b.rot })
    }
    if (by === 'Line' || (RTL.test(line.text) && by !== 'Word')) {
      word++
      if (line.text) push(line.text, 0, line.w)
      continue
    }
    ctx.font = line.font
    const pieces = by === 'Word' ? line.text.split(/(\s+)/).filter(Boolean) : Array.from(graphemes.segment(line.text), (s) => s.segment)
    // Positions come from measuring prefixes, which keeps kerning.
    let at = 0
    let prefix = ''
    let inWord = false
    for (const piece of pieces) {
      prefix += piece
      const end = ctx.measureText(prefix).width
      if (piece.trim()) {
        if (!inWord) word++
        inWord = true
        push(piece, at, end)
      } else inWord = false
      at = end
    }
  }
  return out
}

// ------------------------------------------------------------ animation timing

const inTime = (clip: Clip) => Math.min(getNum(clip, 'animInTime'), clip.duration / 2)
const outTime = (clip: Clip) => Math.min(getNum(clip, 'animOutTime'), clip.duration / 2)

/** True while a title's picture changes from frame to frame. */
export function titleAnimating(clip: Clip, local: number): boolean {
  return (
    getStr(clip, 'animLoop') !== 'None' ||
    getStr(clip, 'textScroll') !== 'None' ||
    getBool(clip, 'karaoke') ||
    (getStr(clip, 'animIn') !== 'None' && local < inTime(clip)) ||
    (getStr(clip, 'animOut') !== 'None' && clip.duration - local < outTime(clip))
  )
}

// ------------------------------------------------------------ drawing

const SCRAMBLE = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&?'
const scrambled = (text: string, seed: number) =>
  Array.from(graphemes.segment(text), ({ segment }, j) => {
    const n = Math.abs(Math.sin((seed + j * 13) * 12.9898) * 43758.5453)
    return segment.trim() ? SCRAMBLE[Math.floor(n) % SCRAMBLE.length] : segment
  }).join('')

/** Scale of the canvas transform: shadows and filters ignore the transform and must be scaled by hand. */
const pixelScale = (ctx: CanvasRenderingContext2D) => {
  const m = ctx.getTransform()
  return Math.hypot(m.a, m.b)
}

/** Decorations around (or behind) the text. `p` 0..1 grows them in. */
function drawDecor(ctx: CanvasRenderingContext2D, clip: Clip, l: TitleLayout, p: number, W: number): void {
  const kind = getStr(clip, 'decor')
  if (kind === 'None' || p <= 0) return
  const th = (l.size * getNum(clip, 'decorSize')) / 100
  const { w, h } = l
  const x = -w / 2
  const y = -h / 2
  ctx.save()
  ctx.fillStyle = ctx.strokeStyle = getStr(clip, 'decorColor')
  ctx.lineWidth = th
  switch (kind) {
    case 'Left Bar':
      ctx.fillRect(x - th * 1.6, y + (h * (1 - p)) / 2, th, h * p)
      break
    case 'Underline':
      ctx.fillRect(x, y + h, w * p, th)
      break
    case 'Top & Bottom':
      ctx.fillRect((-w * p) / 2, y - th, w * p, th)
      ctx.fillRect((-w * p) / 2, y + h, w * p, th)
      break
    case 'Frame':
      ctx.setLineDash([2 * (w + h) * p, 2 * (w + h)])
      ctx.strokeRect(x, y, w, h)
      break
    case 'Corners': {
      const s = Math.min(w, h) * 0.3 * p
      ctx.beginPath()
      for (const [cx, cy, dx, dy] of [[x, y, 1, 1], [-x, y, -1, 1], [-x, -y, -1, -1], [x, -y, 1, -1]]) {
        ctx.moveTo(cx + dx * s, cy)
        ctx.lineTo(cx, cy)
        ctx.lineTo(cx, cy + dy * s)
      }
      ctx.stroke()
      break
    }
    case 'Brackets': {
      const s = h * 0.16
      ctx.beginPath()
      for (const dir of [-1, 1]) {
        const bx = (dir * w * p) / 2
        ctx.moveTo(bx - dir * s, y)
        ctx.lineTo(bx, y)
        ctx.lineTo(bx, -y)
        ctx.lineTo(bx - dir * s, -y)
      }
      ctx.stroke()
      break
    }
    case 'Side Lines': {
      const len = l.size * 1.6 * p
      ctx.fillRect(x - len, -th / 2, len, th)
      ctx.fillRect(-x, -th / 2, len, th)
      break
    }
    case 'Pill':
      ctx.beginPath()
      ctx.roundRect((-w * p) / 2 - (h * p) / 4, y, w * p + (h * p) / 2, h, h / 2)
      ctx.fill()
      break
    case 'Slant Box': {
      const k = h * 0.22
      const right = x - k + (w + 2 * k) * p
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(right + k, y)
      ctx.lineTo(right - k, -y)
      ctx.lineTo(x - 2 * k, -y)
      ctx.fill()
      break
    }
    case 'Speech Bubble':
    case 'Pointer': {
      const r = Math.min(h / 2, l.size * (kind === 'Pointer' ? 0.1 : 0.4))
      const tx = kind === 'Pointer' ? 0 : x + w * 0.24
      ctx.scale(p, p)
      ctx.beginPath()
      ctx.roundRect(x, y, w, h, r)
      ctx.fill()
      ctx.beginPath()
      ctx.moveTo(tx - l.size * 0.28, -y - 1)
      ctx.lineTo(kind === 'Pointer' ? tx : tx - l.size * 0.25, -y + l.size * 0.5)
      ctx.lineTo(tx + l.size * 0.28, -y - 1)
      ctx.fill()
      break
    }
    case 'Band':
      ctx.fillRect(-W * p, y, W * 2 * p, h)
      break
  }
  ctx.restore()
}

function fillFor(ctx: CanvasRenderingContext2D, clip: Clip, l: TitleLayout, color: string, ox: number, oy: number): string | CanvasGradient {
  if (!getBool(clip, 'textGradient')) return color
  const a = (getNum(clip, 'gradientAngle') * Math.PI) / 180
  const rx = (Math.cos(a) * (l.w - l.pad * 2)) / 2
  const ry = (Math.sin(a) * (l.h - l.pad)) / 2
  const g = ctx.createLinearGradient(-rx - ox, -ry - oy, rx - ox, ry - oy)
  g.addColorStop(0, color)
  g.addColorStop(1, getStr(clip, 'textColor2'))
  return g
}

/** Draws a title centred on the origin. `W`×`H` is the frame, for scrolling and bands. */
export function drawTitle(ctx: CanvasRenderingContext2D, clip: Clip, local: number, W: number, H: number): void {
  const l = titleLayout(clip, W)
  const animIn = getStr(clip, 'animIn')
  const animOut = getStr(clip, 'animOut')
  const loop = getStr(clip, 'animLoop')
  const loopT = (local * getNum(clip, 'loopSpeed')) / 100
  const pIn = animIn === 'None' ? 1 : Math.min(1, Math.max(0, local / inTime(clip)))
  const pOut = animOut === 'None' ? 1 : Math.min(1, Math.max(0, (clip.duration - local) / outTime(clip)))
  const path = getStr(clip, 'textPath')
  const scroll = getStr(clip, 'textScroll')
  if (scroll !== 'None') {
    // From just outside one edge of the frame to just outside the other, over the whole clip.
    const k = Math.max(0.01, getNum(clip, 'scale') / 100)
    const q = 0.5 - Math.min(1, Math.max(0, local / clip.duration))
    if (scroll === 'Up') ctx.translate(0, q * (H / k + l.h) - getNum(clip, 'posY') / k)
    else ctx.translate(q * (W / k + l.w) - getNum(clip, 'posX') / k, 0)
  }

  const shell = Math.min(1, pIn * 1.6, pOut * 1.6)
  const grow = 1 - Math.pow(1 - shell, 3)
  if (getBool(clip, 'bgBox') && grow > 0) {
    ctx.save()
    ctx.globalAlpha *= grow
    ctx.fillStyle = getStr(clip, 'bgColor')
    ctx.beginPath()
    ctx.roundRect(-l.w / 2, -l.h / 2, l.w, l.h, Math.min(l.h / 2, (l.size * getNum(clip, 'bgRadius')) / 100))
    ctx.fill()
    ctx.restore()
  }
  drawDecor(ctx, clip, l, grow, W)
  ctx.translate(0, l.oy)

  const karaoke = getBool(clip, 'karaoke')
  const moving = pIn < 1 || pOut < 1 || loop !== 'None'
  const animUnit = getStr(clip, 'animUnit')
  const together = animUnit === 'All at once'
  // How finely the text must be cut up right now.
  let by = 'Line'
  if (path !== 'None') by = 'Character'
  else if (moving && !together && animUnit !== 'Line') by = animUnit
  else if (karaoke) by = 'Word'
  const units = unitsOf(clip, l, by)
  // Which pieces move together (cut finer than they move on a path or with karaoke).
  const groups = units.map((u, i) => (together ? 0 : by === animUnit ? i : animUnit === 'Word' ? u.word : animUnit === 'Line' ? l.lines.indexOf(u.line) : i))
  const groupCount = Math.max(1, ...groups.map((g) => g + 1))

  let sung = -1
  if (karaoke) {
    const words = l.lines.flatMap((x) => x.text.split(/\s+/).filter(Boolean))
    const times = getStr(clip, 'wordTimes').split(',').filter(Boolean).map(Number)
    sung = activeWord(words, times, clip.duration, local)
  }

  const states = groups.map((g) => {
    const s = restState()
    applyTextPreset(s, animIn, staggered(pIn, g, groupCount), g)
    // Out runs the preset backwards, first unit first.
    applyTextPreset(s, animOut, staggered(pOut, groupCount - 1 - g, groupCount), g)
    applyTextLoop(s, loop, loopT, g)
    return s
  })

  const k = pixelScale(ctx)
  const stroke = getNum(clip, 'strokeWidth')
  const shadow = getBool(clip, 'textShadow')
  const glow = getNum(clip, 'glow') / 100
  const underline = getBool(clip, 'underline')
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.letterSpacing = `${getNum(clip, 'letterSpacing')}px`
  ctx.lineJoin = 'round'

  const each = (draw: (u: Unit, text: string) => void) =>
    units.forEach((u, i) => {
      const s = states[i]
      if (s.alpha <= 0.002) return
      const em = u.line.size
      ctx.save()
      ctx.font = u.line.font
      ctx.globalAlpha *= s.alpha
      ctx.translate(u.x + s.dx * em, u.y + s.dy * em)
      if (u.rot + s.rot) ctx.rotate(u.rot + s.rot)
      if (s.scaleX !== 1 || s.scaleY !== 1) ctx.scale(s.scaleX, s.scaleY)
      const filters: string[] = []
      if (s.blur > 0.004) filters.push(`blur(${s.blur * em * k}px)`)
      if (s.hue) filters.push(`hue-rotate(${s.hue}deg)`)
      if (filters.length) ctx.filter = filters.join(' ')
      draw(u, s.scramble ? scrambled(u.text, Math.floor(local * 20) + i * 7) : u.text)
      ctx.restore()
    })

  // Below the fills: shadow, glow and stroke of every unit, so a neighbour's outline never covers a letter.
  if (shadow || glow > 0 || stroke > 0)
    each((u, text) => {
      const x = -u.w / 2
      const size = u.line.size
      const under = (color: string, blur: number, ox: number, oy: number) => {
        ctx.save()
        ctx.shadowColor = color
        ctx.shadowBlur = blur * k
        // The caster is drawn far off canvas and only its shadow lands here, so see-through text keeps a clean shadow.
        const far = 20000
        ctx.shadowOffsetX = ox * k + far
        ctx.shadowOffsetY = oy * k
        const m = ctx.getTransform()
        ctx.setTransform(m.a, m.b, m.c, m.d, m.e - far, m.f)
        ctx.fillStyle = ctx.strokeStyle = '#000'
        if (stroke > 0) {
          ctx.lineWidth = stroke * 2
          ctx.strokeText(text, x, 0)
        }
        ctx.fillText(text, x, 0)
        ctx.restore()
      }
      if (shadow) {
        const a = (getNum(clip, 'textShadowAngle') * Math.PI) / 180
        const d = (size * getNum(clip, 'textShadowDistance')) / 100
        under(getStr(clip, 'textShadowColor'), (size * getNum(clip, 'textShadowBlur')) / 100, Math.cos(a) * d, Math.sin(a) * d)
      }
      if (glow > 0) {
        under(getStr(clip, 'glowColor'), size * 0.6 * glow, 0, 0)
        under(getStr(clip, 'glowColor'), size * 0.18 * glow, 0, 0)
      }
      if (stroke > 0) {
        ctx.lineWidth = stroke * 2
        ctx.strokeStyle = getStr(clip, 'strokeColor')
        ctx.strokeText(text, x, 0)
      }
    })
  each((u, text) => {
    const x = -u.w / 2
    if (karaoke && u.word <= sung) ctx.fillStyle = getStr(clip, 'karaokeColor')
    else if (u.line.sub) ctx.fillStyle = getStr(clip, 'subColor')
    else ctx.fillStyle = fillFor(ctx, clip, l, getStr(clip, 'textColor'), u.x, u.y)
    ctx.fillText(text, x, 0)
    if (underline) ctx.fillRect(x, u.line.size * 0.42, u.w, Math.max(1, u.line.size * 0.06))
  })
}
