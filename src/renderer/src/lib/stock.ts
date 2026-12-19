import { seededRandom } from '@engine/ids'

/**
 * Stock backgrounds. They are drawn, not filmed: each is a small original
 * animation, so they are sharp at any size, loop for as long as needed and
 * carry no licence.
 */

type Ctx = CanvasRenderingContext2D
/** Draws a w×h picture whose top left corner is the origin, at source time `t`. */
type Art = (ctx: Ctx, t: number, w: number, h: number) => void

export interface StockItem {
  id: string
  name: string
  category: string
  kind: 'video' | 'image'
  duration: number
  popular?: boolean
  draw: Art
}

const TAU = Math.PI * 2
const fill = (ctx: Ctx, w: number, h: number, ...stops: string[]) => {
  const g = ctx.createLinearGradient(0, 0, 0, h)
  stops.forEach((c, i) => g.addColorStop(stops.length === 1 ? 0 : i / (stops.length - 1), c))
  ctx.fillStyle = g
  ctx.fillRect(0, 0, w, h)
}
const blob = (ctx: Ctx, x: number, y: number, r: number, hsl: string, a: number) => {
  const g = ctx.createRadialGradient(x, y, 0, x, y, r)
  g.addColorStop(0, `hsla(${hsl}, ${a})`)
  g.addColorStop(0.5, `hsla(${hsl}, ${a * 0.45})`)
  g.addColorStop(1, `hsla(${hsl}, 0)`)
  ctx.fillStyle = g
  ctx.fillRect(x - r, y - r, r * 2, r * 2)
}
/** A wavy line across the picture. */
const wave = (ctx: Ctx, w: number, y: (x: number) => number) => {
  ctx.beginPath()
  for (let i = 0; i <= 60; i++) ctx.lineTo((i / 60) * w, y(i / 60))
}
const each = (seed: number, n: number, fn: (r: () => number, i: number) => void) => {
  const r = seededRandom(seed)
  for (let i = 0; i < n; i++) fn(r, i)
}
const frac = (x: number) => x - Math.floor(x)

const aurora: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#050b1e', '#0a1c33', '#0d2a36')
  each(3, 90, (r) => {
    ctx.fillStyle = `rgba(255,255,255,${0.15 + r() * 0.5})`
    ctx.fillRect(r() * w, r() * h * 0.7, h / 540, h / 540)
  })
  ctx.globalCompositeOperation = 'lighter'
  for (let k = 0; k < 4; k++)
    for (let j = 0; j < 140; j++) {
      const i = j / 5
      const x = (i / 27) * w
      const y = h * (0.42 + 0.1 * k * 0.5) + Math.sin(i * 0.33 + t * (0.3 + k * 0.1) + k * 2) * h * 0.1
      const len = h * (0.22 + 0.1 * Math.sin(i * 0.8 + t * 0.7 + k))
      const g = ctx.createLinearGradient(0, y - len, 0, y + len * 0.3)
      g.addColorStop(0, 'hsla(0,0%,0%,0)')
      g.addColorStop(0.7, `hsla(${150 + k * 28},85%,55%,0.036)`)
      g.addColorStop(1, 'hsla(0,0%,0%,0)')
      ctx.fillStyle = g
      ctx.fillRect(x - w / 27, y - len, (w / 27) * 2, len * 1.3)
    }
}
const grid: Art = (ctx, t, w, h) => {
  const hy = h * 0.52
  fill(ctx, w, h, '#12042b', '#3a0d5c', '#120424')
  const g = ctx.createLinearGradient(0, hy - h * 0.34, 0, hy)
  g.addColorStop(0, '#ffd75e')
  g.addColorStop(1, '#ff3c8e')
  ctx.fillStyle = g
  ctx.beginPath()
  ctx.arc(w / 2, hy, h * 0.27, Math.PI, 0)
  ctx.fill()
  ctx.fillStyle = '#3a0d5c'
  for (let i = 0; i < 5; i++) ctx.fillRect(w / 2 - h * 0.3, hy - h * 0.035 * (i + 1), h * 0.6, h * (0.014 - i * 0.002))
  ctx.fillStyle = '#12042b'
  ctx.fillRect(0, hy, w, h - hy)
  ctx.strokeStyle = '#ff4fd8'
  ctx.lineWidth = h / 400
  ctx.beginPath()
  for (let i = -22; i <= 22; i++) {
    ctx.moveTo(w / 2 + i * w * 0.035, hy)
    ctx.lineTo(w / 2 + i * w * 0.26, h)
  }
  for (let i = 0; i < 14; i++) {
    const y = hy + (h - hy) * Math.pow((i + frac(t * 0.8)) / 14, 2.4)
    ctx.moveTo(0, y)
    ctx.lineTo(w, y)
  }
  ctx.stroke()
}
const gradientFlow =
  (hues: number[], base: string): Art =>
  (ctx, t, w, h) => {
    fill(ctx, w, h, base)
    hues.forEach((hue, i) => blob(ctx, w * (0.5 + 0.42 * Math.sin(t * 0.21 + i * 2.1)), h * (0.5 + 0.4 * Math.cos(t * 0.17 + i * 1.7)), Math.max(w, h) * 0.55, `${hue},80%,58%`, 0.85))
  }
const particles: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#071018', '#0d2230')
  each(8, 130, (r) => {
    const depth = 0.3 + r() * 0.7
    const x = frac(r() + t * 0.012 * depth + Math.sin(t * 0.3 + r() * 9) * 0.01) * w
    const y = frac(r() - t * 0.02 * depth) * h
    blob(ctx, x, y, h * 0.02 * depth * (1 + r()), '185,90%,75%', 0.25 + 0.5 * depth * (0.5 + 0.5 * Math.sin(t * 1.4 + r() * 20)))
  })
}
const ink: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#f3efe6')
  each(12, 9, (r, i) => {
    const age = frac(t / 14 + i / 9)
    const x = w * (0.15 + r() * 0.7)
    const y = h * (0.15 + r() * 0.7)
    const size = h * 0.55 * Math.sqrt(age)
    const hue = [215, 335, 265][i % 3]
    ctx.globalCompositeOperation = 'multiply'
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * TAU + i + t * 0.05
      blob(ctx, x + Math.cos(a) * size * 0.42, y + Math.sin(a) * size * 0.42, Math.max(1, size * 0.6), `${hue + k * 5},70%,45%`, 0.3 * (1 - age))
    }
  })
}
const nightSky: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#04060f', '#0c1633', '#27305c')
  each(5, 260, (r) => {
    const s = (0.6 + r() * 1.8) * (h / 1080)
    ctx.fillStyle = `rgba(255,255,255,${0.25 + 0.65 * (0.5 + 0.5 * Math.sin(t * (1 + r() * 2) + r() * 30))})`
    ctx.fillRect(frac(r() + t * 0.0008) * w, r() * h * 0.85, s, s)
  })
  const p = frac(t / 5)
  if (p < 0.12) {
    const x = w * (0.2 + 0.5 * frac(Math.floor(t / 5) * 0.37) + p * 2.2)
    const y = h * (0.1 + p * 1.8)
    ctx.strokeStyle = `rgba(255,255,255,${1 - p / 0.12})`
    ctx.lineWidth = h / 450
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x - w * 0.07, y - h * 0.06)
    ctx.stroke()
  }
  ctx.fillStyle = '#05070d'
  wave(ctx, w, (x) => h * (0.86 - 0.06 * Math.sin(x * 5) - 0.03 * Math.sin(x * 13)))
  ctx.lineTo(w, h)
  ctx.lineTo(0, h)
  ctx.fill()
}
const sunsetSea: Art = (ctx, t, w, h) => {
  const hy = h * 0.56
  fill(ctx, w, h, '#2a2455', '#b0476d', '#ff9a5a', '#ffcf7a')
  blob(ctx, w / 2, hy, h * 0.5, '40,100%,75%', 0.8)
  ctx.fillStyle = '#fff3cf'
  ctx.beginPath()
  ctx.arc(w / 2, hy - h * 0.04, h * 0.085, 0, TAU)
  ctx.fill()
  const g = ctx.createLinearGradient(0, hy, 0, h)
  g.addColorStop(0, '#c8664f')
  g.addColorStop(1, '#1d1f45')
  ctx.fillStyle = g
  ctx.fillRect(0, hy, w, h - hy)
  each(4, 110, (r) => {
    const d = r()
    const spread = 0.05 + d * 0.4
    const x = w * (0.5 + (r() - 0.5) * spread * 2) + Math.sin(t * 1.3 + r() * 20) * w * 0.01
    ctx.fillStyle = `rgba(255,225,165,${0.5 * (0.5 + 0.5 * Math.sin(t * 2 + r() * 30)) * (1 - d * 0.6)})`
    ctx.fillRect(x, hy + (h - hy) * d, w * (0.01 + d * 0.05), h * (0.002 + d * 0.004))
  })
}
const hills: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#8fc6e8', '#dff0ee')
  each(9, 5, (r, i) => {
    const x = (frac(r() + t * 0.006 * (1 + i * 0.3)) * 1.4 - 0.2) * w
    const y = h * (0.1 + r() * 0.25)
    for (let k = 0; k < 5; k++) blob(ctx, x + (k - 2) * h * 0.06, y + Math.sin(k * 2) * h * 0.012, h * 0.09, '0,0%,100%', 0.7)
  })
  for (let k = 0; k < 5; k++) {
    ctx.fillStyle = `hsl(${168 - k * 12}, ${22 + k * 8}%, ${66 - k * 11}%)`
    const shift = t * 0.01 * (k + 1)
    wave(ctx, w, (x) => h * (0.5 + k * 0.1 + 0.06 * Math.sin((x + shift) * (4 + k) + k * 2) + 0.02 * Math.sin((x + shift) * 17 + k)))
    ctx.lineTo(w, h)
    ctx.lineTo(0, h)
    ctx.fill()
  }
}
const snow: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#1b2740', '#5a7091')
  each(6, 190, (r) => {
    const d = 0.25 + r() * 0.75
    const y = frac(r() + t * 0.07 * d)
    blob(ctx, frac(r() + Math.sin(t * 0.5 + r() * 10) * 0.02) * w, y * h * 1.05, h * 0.011 * d, '0,0%,100%', 0.9 * d)
  })
}
const bokeh: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#0a0a14', '#1a1426')
  ctx.globalCompositeOperation = 'lighter'
  each(7, 46, (r) => {
    const x = frac(r() + t * 0.006 * (r() - 0.5)) * w
    const y = h * (0.15 + r() * 0.8)
    const rad = h * (0.025 + r() * 0.07)
    ctx.fillStyle = `hsla(${[35, 15, 200, 320, 50][Math.floor(r() * 5)]},90%,60%,${0.1 + 0.2 * (0.5 + 0.5 * Math.sin(t * (0.4 + r()) + r() * 20))})`
    ctx.beginPath()
    ctx.arc(x, y, rad, 0, TAU)
    ctx.fill()
  })
}
const skyline: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#0b1030', '#3b2a5e', '#c25b6a')
  for (let layer = 0; layer < 3; layer++) {
    const r = seededRandom(20 + layer)
    ctx.fillStyle = ['#2d2350', '#1a1638', '#0b0c1f'][layer]
    let x = -w * 0.02
    while (x < w) {
      const bw = w * (0.035 + r() * 0.05)
      const bh = h * (0.5 - layer * 0.1) * (0.55 + r() * 0.6)
      const top = h - bh
      ctx.fillStyle = ['#2d2350', '#1a1638', '#0b0c1f'][layer]
      ctx.fillRect(x, top, bw + 1, bh)
      const cell = h * 0.022
      for (let wy = top + cell; wy < h - cell; wy += cell * 1.6)
        for (let wx = x + cell * 0.6; wx < x + bw - cell; wx += cell * 1.2) {
          const seed = r()
          if (seed < 0.36 && Math.sin(t * 0.3 + seed * 400) > -0.8) {
            ctx.fillStyle = `rgba(255,${205 + Math.floor(seed * 100)},140,${0.25 + layer * 0.25})`
            ctx.fillRect(wx, wy, cell * 0.5, cell * 0.8)
          }
        }
      x += bw + w * 0.004
    }
  }
}
const trails: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#06070d', '#10131f')
  ctx.globalCompositeOperation = 'lighter'
  ctx.lineCap = 'round'
  each(14, 34, (r, i) => {
    const away = i % 2 === 0
    const speed = 0.25 + r() * 0.5
    const lane = (0.12 + r() * 0.8) * (away ? 1 : -1)
    const p = frac(r() + t * speed)
    const q = away ? 1 - p : p
    const at = (k: number): [number, number] => [w / 2 + lane * w * 0.75 * k * k, h * 0.45 + h * 0.6 * k * k]
    const a = at(Math.max(0.02, q - 0.14))
    const b = at(q)
    ctx.strokeStyle = away ? 'rgba(255,50,50,0.75)' : 'rgba(255,240,205,0.75)'
    ctx.lineWidth = Math.max(0.5, h * 0.012 * q)
    ctx.beginPath()
    ctx.moveTo(...a)
    ctx.lineTo(...b)
    ctx.stroke()
  })
}
const shards: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#0e0b1e')
  const n = 9
  const cell = w / n
  const at = (x: number, y: number): [number, number] => [x * cell + Math.sin(t * 0.5 + x * 3.1 + y * 5.7) * cell * 0.32, y * cell + Math.cos(t * 0.43 + x * 4.3 + y * 2.9) * cell * 0.32]
  for (let y = -1; y <= Math.ceil(h / cell); y++)
    for (let x = -1; x <= n; x++)
      for (const up of [0, 1]) {
        const p = up ? [at(x, y), at(x + 1, y), at(x, y + 1)] : [at(x + 1, y), at(x + 1, y + 1), at(x, y + 1)]
        ctx.fillStyle = ctx.strokeStyle = `hsl(${200 + 110 * Math.sin(x * 0.5 + y * 0.8 + up + t * 0.3)}, 65%, ${38 + 20 * Math.sin(x * 2.3 + y * 1.9 + up * 2 + t * 0.6)}%)`
        ctx.beginPath()
        p.forEach((q) => ctx.lineTo(...q))
        ctx.closePath()
        ctx.fill()
        ctx.stroke()
      }
}
const lines: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#0b1320', '#101b2e')
  ctx.lineWidth = h / 500
  for (let i = 0; i < 36; i++) {
    ctx.strokeStyle = `hsla(${170 + i * 3}, 85%, 62%, ${0.15 + 0.6 * (i / 36)})`
    wave(ctx, w, (x) => h * (0.5 + (i - 18) * 0.011 + Math.sin(x * 4 + t * 0.6 + i * 0.07) * 0.16 * Math.sin(x * Math.PI) + Math.sin(x * 9 - t * 0.5 + i * 0.12) * 0.05))
    ctx.stroke()
  }
}
const rings: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#0f1216')
  const R = Math.hypot(w, h) / 2
  for (let i = 15; i >= 0; i--) {
    const p = (i + frac(t * 0.35)) / 16
    ctx.strokeStyle = `hsla(${frac((i - Math.floor(t * 0.35)) / 16 + 10) * 360}, 75%, 60%, ${Math.min(1, p * 2) * 0.9})`
    ctx.lineWidth = R * 0.028 * (0.4 + p)
    ctx.beginPath()
    ctx.arc(w / 2, h / 2, R * p * 1.05, 0, TAU)
    ctx.stroke()
  }
}
const dots: Art = (ctx, t, w, h) => {
  fill(ctx, w, h, '#ffd94a')
  const step = h / 14
  ctx.fillStyle = '#ff5d73'
  ctx.beginPath()
  for (let y = 0; y <= 14; y++)
    for (let x = 0; x * step <= w + step; x++) {
      const r = step * (0.14 + 0.3 * (0.5 + 0.5 * Math.sin(Math.hypot(x * step - w / 2, y * step - h / 2) / step / 1.3 - t * 2.4)))
      ctx.moveTo(x * step + r, y * step)
      ctx.arc(x * step, y * step, r, 0, TAU)
    }
  ctx.fill()
}
const solid =
  (color: string): Art =>
  (ctx, _t, w, h) => {
    ctx.fillStyle = color
    ctx.fillRect(0, 0, w, h)
  }

const list = (category: string, rows: [name: string, draw: Art, duration: number, popular?: boolean][], kind: StockItem['kind'] = 'video'): StockItem[] =>
  rows.map(([name, draw, duration, popular]) => ({ id: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), name, category, kind, duration, popular, draw }))

export const STOCK: StockItem[] = [
  ...list('Backgrounds', [
    ['Aurora Drift', aurora, 12, true],
    ['Neon Grid Loop', grid, 10, true],
    ['Soft Gradient Flow', gradientFlow([200, 265, 325, 175], '#24305e'), 14],
    ['Warm Gradient Flow', gradientFlow([12, 38, 340, 55], '#6b2a3a'), 14],
    ['Particle Field', particles, 12],
    ['Ink Bloom', ink, 14]
  ]),
  ...list('Nature', [
    ['Night Sky', nightSky, 15],
    ['Sunset Sea', sunsetSea, 12, true],
    ['Rolling Hills', hills, 14],
    ['Falling Snow', snow, 12]
  ]),
  ...list('City', [
    ['City Bokeh', bokeh, 12],
    ['Skyline at Night', skyline, 12],
    ['Night Traffic', trails, 10]
  ]),
  ...list('Abstract', [
    ['Prism Shards', shards, 12],
    ['Wave Lines', lines, 12],
    ['Color Rings', rings, 10],
    ['Dot Pulse', dots, 10]
  ]),
  ...list(
    'Color Mattes',
    [
      ['Pure Black', solid('#000000'), 5],
      ['Pure White', solid('#ffffff'), 5],
      ['Studio Gray', solid('#8a8d93'), 5],
      ['Signal Teal', solid('#00d1c1'), 5],
      ['Sunset Coral', solid('#ff5d73'), 5]
    ],
    'image'
  )
]
const byId = new Map(STOCK.map((s) => [s.id, s]))

/** Draws a stock item with its top left corner at the origin. False when there is no such item. */
export function drawStock(ctx: Ctx, id: string, t: number, w: number, h: number): boolean {
  const s = byId.get(id)
  if (!s) return false
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, w, h)
  ctx.clip()
  s.draw(ctx, t, w, h)
  ctx.restore()
  return true
}
