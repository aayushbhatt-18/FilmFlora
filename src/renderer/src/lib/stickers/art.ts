/**
 * The built-in stickers: original vector art drawn with Canvas 2D on a
 * −50..50 grid, animated by `t` (seconds). `c` is the sticker's main colour,
 * which the user can change. Every loop is seamless and depends only on `t`,
 * so a frame looks the same in the preview and in the export.
 */

export interface StickerArt {
  id: string
  name: string
  category: string
  popular?: boolean
  color: string
  draw: (g: CanvasRenderingContext2D, t: number, c: string) => void
}

type G = CanvasRenderingContext2D
const TAU = Math.PI * 2
const sin = Math.sin
const cos = Math.cos
const INK = '#23252B'
const frac = (v: number) => v - Math.floor(v)
const clamp = (v: number) => Math.min(1, Math.max(0, v))
/** 0→1→0 over one period. */
const wave = (t: number, f = 1) => 0.5 - 0.5 * cos(t * f * TAU)
/** Springy beat: a quick swell at the start of each period. */
const beat = (t: number, f = 1) => Math.exp(-frac(t * f) * 6) * sin(frac(t * f) * 14)

function circle(g: G, x: number, y: number, r: number, fill?: string, stroke?: string, lw = 3) {
  g.beginPath()
  g.arc(x, y, Math.max(0, r), 0, TAU)
  paint(g, fill, stroke, lw)
}
function oval(g: G, x: number, y: number, rx: number, ry: number, fill?: string, rot = 0) {
  g.beginPath()
  g.ellipse(x, y, Math.max(0, rx), Math.max(0, ry), rot, 0, TAU)
  paint(g, fill)
}
function path(g: G, d: string, fill?: string, stroke?: string, lw = 3) {
  const p = new Path2D(d)
  if (fill) {
    g.fillStyle = fill
    g.fill(p)
  }
  if (stroke) {
    g.strokeStyle = stroke
    g.lineWidth = lw
    g.stroke(p)
  }
}
function paint(g: G, fill?: string, stroke?: string, lw = 3) {
  if (fill) {
    g.fillStyle = fill
    g.fill()
  }
  if (stroke) {
    g.strokeStyle = stroke
    g.lineWidth = lw
    g.stroke()
  }
}
function box(g: G, x: number, y: number, w: number, h: number, r: number, fill?: string, stroke?: string, lw = 3) {
  g.beginPath()
  g.roundRect(x, y, w, h, r)
  paint(g, fill, stroke, lw)
}
function star(g: G, x: number, y: number, r: number, inner: number, n: number, rot: number, fill?: string, stroke?: string, lw = 3) {
  g.beginPath()
  for (let i = 0; i < n * 2; i++) {
    const a = rot + (i * Math.PI) / n - Math.PI / 2
    const k = i % 2 ? inner : r
    g.lineTo(x + cos(a) * k, y + sin(a) * k)
  }
  g.closePath()
  paint(g, fill, stroke, lw)
}
function at(g: G, x: number, y: number, rot: number, scale: number, fn: () => void) {
  g.save()
  g.translate(x, y)
  g.rotate(rot)
  g.scale(scale, scale)
  fn()
  g.restore()
}
function label(g: G, text: string, y: number, size: number, color: string) {
  g.font = `800 ${size}px Inter, "Segoe UI", Arial, sans-serif`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = color
  g.fillText(text, 0, y)
}
const HEART = 'M0 30 C-44 2 -32 -32 -12 -28 C-4 -27 0 -20 0 -16 C0 -20 4 -27 12 -28 C32 -32 44 2 0 30Z'
const BOLT = 'M8 -42 L-24 8 L-4 8 L-10 42 L24 -10 L4 -10 Z'
const ARROW = 'M-40 -9 L10 -9 L10 -26 L42 0 L10 26 L10 9 L-40 9 Z'

function face(g: G, c: string, blink = 1) {
  const r = g.createRadialGradient(-12, -14, 4, 0, 0, 44)
  r.addColorStop(0, '#FFF3B0')
  r.addColorStop(0.45, c)
  r.addColorStop(1, c)
  circle(g, 0, 0, 40)
  g.fillStyle = r
  g.fill()
  if (blink > 0) {
    oval(g, -14, -8, 5, 7 * blink, INK)
    oval(g, 14, -8, 5, 7 * blink, INK)
  }
}
const blinkAt = (t: number) => (frac(t / 2.4) > 0.94 ? 0.12 : 1)
const line = (g: G) => {
  g.lineCap = 'round'
  g.lineJoin = 'round'
}

const emoji: StickerArt[] = [
  { id: 'smile', name: 'Happy Face', category: 'Emoji', popular: true, color: '#FFC83D', draw: (g, t, c) => at(g, 0, 0, sin(t * 3) * 0.1, 1, () => { line(g); face(g, c, blinkAt(t)); path(g, 'M-18 10 Q0 30 18 10', undefined, INK, 4.5) }) },
  { id: 'laugh', name: 'Laughing', category: 'Emoji', popular: true, color: '#FFC83D', draw: (g, t, c) => at(g, 0, -Math.abs(sin(t * 9)) * 4, sin(t * 4.5) * 0.12, 1, () => { line(g); face(g, c, 0); path(g, 'M-22 -8 L-12 -12 L-8 -4 M22 -8 L12 -12 L8 -4', undefined, INK, 4); path(g, 'M-20 6 H20 Q18 30 0 30 Q-18 30 -20 6Z', INK); path(g, 'M-11 25 Q0 16 11 25 Q0 33 -11 25Z', '#FF5F6D'); for (const d of [-1, 1]) oval(g, d * (28 + wave(t, 1.4) * 6), 2 + frac(t * 1.4) * 12, 4, 6, '#6FC8FF', d * 0.5) }) },
  { id: 'heart-eyes', name: 'Heart Eyes', category: 'Emoji', color: '#FFC83D', draw: (g, t, c) => { line(g); face(g, c, 0); const k = 0.42 + beat(t, 1.2) * 0.08; for (const x of [-15, 15]) at(g, x, -8, 0, k, () => path(g, HEART, '#FF3B5C')); path(g, 'M-16 12 Q0 30 16 12', undefined, INK, 4.5) } },
  { id: 'cool', name: 'Shades On', category: 'Emoji', color: '#FFC83D', draw: (g, t, c) => { line(g); face(g, c, 0); path(g, 'M-10 18 Q4 24 16 14', undefined, INK, 4.5); const y = -10 - Math.pow(Math.max(0, 1 - frac(t / 3) * 4), 2) * 34; path(g, `M-32 ${y} H32 L28 ${y + 14} Q16 ${y + 20} 6 ${y + 4} H-6 Q-16 ${y + 20} -28 ${y + 14}Z`, INK); path(g, `M-24 ${y + 4} L-16 ${y + 4}`, undefined, 'rgba(255,255,255,0.7)', 3) } },
  { id: 'wow', name: 'Wow', category: 'Emoji', color: '#FFC83D', draw: (g, t, c) => { line(g); const k = wave(t, 0.8); face(g, c, 1 + k * 0.4); oval(g, 0, 18, 8 + k * 3, 8 + k * 6, INK); path(g, `M-20 ${-24 - k * 5} Q-14 ${-29 - k * 5} -8 ${-24 - k * 5} M8 ${-24 - k * 5} Q14 ${-29 - k * 5} 20 ${-24 - k * 5}`, undefined, INK, 3.5) } },
  { id: 'cry', name: 'Teary', category: 'Emoji', color: '#FFC83D', draw: (g, t, c) => { line(g); face(g, c, blinkAt(t)); path(g, 'M-14 22 Q0 10 14 22', undefined, INK, 4.5); for (const [x, o] of [[-17, 0], [17, 0.5]]) { const p = frac(t * 0.8 + o); g.globalAlpha = 1 - p * p; oval(g, x, 4 + p * 30, 5, 7, '#5CB8FF'); g.globalAlpha = 1 } } },
  { id: 'angry', name: 'Fuming', category: 'Emoji', color: '#FF7A4D', draw: (g, t, c) => { line(g); at(g, sin(t * 40) * 1.2, 0, 0, 1, () => { face(g, c); path(g, 'M-24 -22 L-7 -14 M24 -22 L7 -14', undefined, INK, 5); path(g, 'M-14 22 Q0 12 14 22', undefined, INK, 4.5) }); for (const d of [-1, 1]) { const p = frac(t * 1.2); g.globalAlpha = 1 - p; circle(g, d * (36 + p * 10), -30 - p * 12, 4 + p * 6, '#E8EAEE'); g.globalAlpha = 1 } } },
  { id: 'sleepy', name: 'Sleepy', category: 'Emoji', color: '#FFC83D', draw: (g, t, c) => { line(g); at(g, 0, 4, 0, 0.9 + wave(t, 0.4) * 0.04, () => { face(g, c, 0); path(g, 'M-21 -6 Q-14 0 -7 -6 M7 -6 Q14 0 21 -6', undefined, INK, 4); oval(g, 0, 18, 5 + wave(t, 0.4) * 3, 5 + wave(t, 0.4) * 3, INK) }); for (let i = 0; i < 3; i++) { const p = frac(t * 0.35 + i / 3); g.globalAlpha = sin(p * Math.PI); at(g, 20 + p * 18 + sin(p * 9) * 3, -20 - p * 24, 0, 0.5 + p * 0.7, () => label(g, 'Z', 0, 18, '#8FB8FF')); g.globalAlpha = 1 } } },
  { id: 'thumbs', name: 'Thumbs Up', category: 'Emoji', color: '#4DA3FF', draw: (g, t, c) => at(g, 0, 0, -0.1 + beat(t, 0.9) * 0.22, 1 + beat(t, 0.9) * 0.08, () => { line(g); path(g, 'M-12 -2 L2 -36 Q14 -38 14 -24 L11 -8 H30 Q40 -6 37 4 L31 28 Q29 35 20 35 H-12Z', c, INK, 3); box(g, -34, -4, 18, 40, 4, '#FFFFFF', INK, 3) }) },
  { id: 'clap', name: 'Applause', category: 'Emoji', color: '#FFC83D', draw: (g, t, c) => { line(g); const k = Math.abs(sin(t * 9)); for (const d of [-1, 1]) at(g, d * (4 + k * 10), 8, d * (0.22 + k * 0.2), 1, () => { box(g, -11, -20, 22, 40, 9, c, INK, 3); for (let i = 0; i < 3; i++) box(g, -10 + i * 7, -34 + Math.abs(i - 1) * 4, 6.5, 22, 3.2, c, INK, 2.4) }); if (k < 0.35) for (const a of [-0.5, 0, 0.5]) at(g, sin(a) * 40, -cos(a) * 42 + 2, a, 1, () => path(g, 'M0 0 V-8', undefined, '#FFE48A', 4)) } },
  { id: 'hundred', name: 'One Hundred', category: 'Emoji', color: '#FF3B4E', draw: (g, t, c) => at(g, 0, 0, -0.12, 1 + beat(t, 1) * 0.1, () => { line(g); label(g, '100', -6, 42, c); const p = clamp(frac(t / 2) * 4); path(g, `M-36 22 L${-36 + 72 * p} ${22 - 4 * p}`, undefined, c, 5); path(g, `M-26 33 L${-26 + 52 * clamp(p * 1.4 - 0.4)} ${33 - 3 * p}`, undefined, c, 4) }) }
]

const arrows: StickerArt[] = [
  { id: 'arrow', name: 'Bold Arrow', category: 'Arrows', popular: true, color: '#FF3D6E', draw: (g, t, c) => at(g, wave(t, 1.2) * 8 - 4, 0, 0, 0.95, () => { line(g); path(g, ARROW, c, '#FFFFFF', 5) }) },
  { id: 'arrow-up', name: 'Point Up', category: 'Arrows', color: '#00D1C1', draw: (g, t, c) => at(g, 0, 4 - wave(t, 1.2) * 8, -Math.PI / 2, 0.95, () => { line(g); path(g, ARROW, c, '#FFFFFF', 5) }) },
  { id: 'move', name: 'Swoosh Arrow', category: 'Arrows', color: '#FFD23F', draw: (g, t, c) => { line(g); const p = clamp(frac(t / 1.8) * 2.2); g.setLineDash([130 * p, 200]); path(g, 'M-42 22 C-30 -34 20 -34 34 10', undefined, c, 8); g.setLineDash([]); if (p >= 0.8) at(g, 34, 10, 1.3, (p - 0.8) * 5, () => path(g, 'M-16 -14 L2 0 L-16 14', undefined, c, 8)) } },
  { id: 'arrow-big', name: 'Chevron Run', category: 'Arrows', color: '#7C5CFF', draw: (g, t, c) => { line(g); for (let i = 0; i < 3; i++) { g.globalAlpha = 0.25 + 0.75 * wave(t * 1.1 - i * 0.22); path(g, `M${-34 + i * 24} -26 L${-12 + i * 24} 0 L${-34 + i * 24} 26`, undefined, c, 11) } g.globalAlpha = 1 } },
  { id: 'arrow-loop', name: 'Curly Pointer', category: 'Arrows', color: '#FFFFFF', draw: (g, t, c) => { line(g); const p = clamp(frac(t / 2.2) * 2); g.setLineDash([230 * p, 400]); path(g, 'M-40 -30 C10 -40 26 8 0 10 C-22 11 -16 -20 8 -14 C28 -8 32 14 32 32', undefined, c, 6); g.setLineDash([]); if (p > 0.85) at(g, 32, 34, 0, (p - 0.85) / 0.15, () => path(g, 'M-13 -13 L0 2 L13 -13', undefined, c, 6)) } },
  { id: 'circle-mark', name: 'Scribble Circle', category: 'Arrows', color: '#FF4040', draw: (g, t, c) => { line(g); const p = clamp(frac(t / 2.4) * 2.4); g.setLineDash([420 * p, 600]); path(g, 'M30 -24 C6 -44 -42 -32 -42 0 C-42 34 34 40 42 4 C46 -24 8 -38 -18 -32 C-40 -24 -46 10 -26 24 C0 40 38 24 38 0', undefined, c, 4.5); g.setLineDash([]) } },
  { id: 'cursor', name: 'Click Here', category: 'Arrows', color: '#FFFFFF', draw: (g, t, c) => { line(g); const p = frac(t / 1.4); const press = p < 0.2 ? sin((p / 0.2) * Math.PI) : 0; if (p > 0.1 && p < 0.7) { g.globalAlpha = 1 - (p - 0.1) / 0.6; circle(g, -10, -14, ((p - 0.1) / 0.6) * 34, undefined, '#00D1C1', 4); g.globalAlpha = 1 } at(g, -10, -14, 0, 1 - press * 0.16, () => path(g, 'M0 0 L0 46 L11 36 L19 54 L28 50 L20 32 L35 32 Z', c, INK, 3.5)) } }
]

const shapes: StickerArt[] = [
  { id: 'star', name: 'Star Burst', category: 'Shapes', popular: true, color: '#FFD23F', draw: (g, t, c) => { line(g); star(g, 0, 0, 34 + beat(t, 0.8) * 5, 15, 5, sin(t * 2) * 0.15, c, '#FFFFFF', 3); for (let i = 0; i < 8; i++) { const p = frac(t * 0.8); const a = (i * TAU) / 8; g.globalAlpha = 1 - p; circle(g, cos(a) * (34 + p * 14), sin(a) * (34 + p * 14), 3 * (1 - p), c) } g.globalAlpha = 1 } },
  { id: 'hexagon', name: 'Hex Pulse', category: 'Shapes', color: '#00D1C1', draw: (g, t, c) => { line(g); for (let i = 0; i < 3; i++) { const p = frac(t * 0.5 + i / 3); g.globalAlpha = 1 - p; g.beginPath(); for (let k = 0; k < 6; k++) g.lineTo(cos((k * TAU) / 6 + t * 0.3) * (8 + p * 38), sin((k * TAU) / 6 + t * 0.3) * (8 + p * 38)); g.closePath(); paint(g, undefined, c, 5) } g.globalAlpha = 1 } },
  { id: 'triangle', name: 'Triangle Trail', category: 'Shapes', color: '#FF7A2F', draw: (g, t, c) => { line(g); for (let i = 3; i >= 0; i--) at(g, 0, 4, (t - i * 0.12) * 1.5, 1 - i * 0.2, () => { g.globalAlpha = 1 - i * 0.22; path(g, 'M0 -38 L33 19 L-33 19Z', undefined, c, 5) }); g.globalAlpha = 1 } },
  { id: 'ring', name: 'Ring Spinner', category: 'Shapes', color: '#4DA3FF', draw: (g, t, c) => { line(g); circle(g, 0, 0, 34, undefined, 'rgba(255,255,255,0.18)', 9); g.beginPath(); const a = t * 4; g.arc(0, 0, 34, a, a + 1.2 + wave(t, 0.5) * 3); paint(g, undefined, c, 9) } },
  { id: 'burst', name: 'Comic Burst', category: 'Shapes', color: '#FF3B4E', draw: (g, t, c) => at(g, 0, 0, sin(t * 3) * 0.06, 1 + beat(t, 1) * 0.1, () => { line(g); star(g, 0, 0, 47, 31, 12, 0, '#FFE14D', INK, 3); star(g, 0, 0, 36, 24, 12, 0.13, c); label(g, 'POW', 1, 19, '#FFFFFF') }) },
  { id: 'lines', name: 'Speed Lines', category: 'Shapes', color: '#FFFFFF', draw: (g, t, c) => { line(g); for (let i = 0; i < 18; i++) { const a = (i * TAU) / 18 + (i % 3) * 0.05; const p = frac(t * 1.6 + ((i * 7) % 18) / 18); g.globalAlpha = sin(p * Math.PI); const r = 22 + p * 18; path(g, `M${cos(a) * r} ${sin(a) * r} L${cos(a) * (r + 9)} ${sin(a) * (r + 9)}`, undefined, c, 3.5) } g.globalAlpha = 1 } },
  { id: 'squares', name: 'Pixel Pop', category: 'Shapes', color: '#C792FF', draw: (g, t, c) => { for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) { const s = 18 * (0.3 + 0.7 * wave(t * 0.7 - (x + y) * 0.1)); g.globalAlpha = s / 18; box(g, -33 + x * 22 - s / 2, -33 + y * 22 - s / 2, s, s, 3, c) } g.globalAlpha = 1 } }
]

const callouts: StickerArt[] = [
  { id: 'message', name: 'Speech Bubble', category: 'Callouts', popular: true, color: '#FFFFFF', draw: (g, t, c) => at(g, 0, 0, 0, 1 + beat(t, 0.6) * 0.05, () => { line(g); path(g, 'M-30 -32 H30 Q42 -32 42 -20 V6 Q42 18 30 18 H2 L-16 36 V18 H-30 Q-42 18 -42 6 V-20 Q-42 -32 -30 -32Z', c, INK, 4); for (let i = 0; i < 3; i++) circle(g, -18 + i * 18, -7 - Math.max(0, sin(t * 6 - i * 0.8)) * 7, 5.5, INK) }) },
  { id: 'thought', name: 'Thought Cloud', category: 'Callouts', color: '#FFFFFF', draw: (g, t, c) => { line(g); const b = sin(t * 2) * 1.5; g.beginPath(); for (const [x, y, r] of [[-20, -10, 17], [0, -22, 18], [21, -12, 17], [12, 5, 16], [-11, 6, 16]]) { g.moveTo(x + r, y + b); g.arc(x, y + b, r, 0, TAU) } paint(g, undefined, INK, 7); paint(g, c); circle(g, -24, 28 + b * 0.6, 6, c, INK, 3); circle(g, -34, 40 + b * 0.3, 3.5, c, INK, 3); label(g, '?', -8 + b, 26, INK) } },
  { id: 'bell', name: 'Bell Alert', category: 'Callouts', color: '#FFB020', draw: (g, t, c) => { line(g); const ring = frac(t / 1.6) < 0.6 ? sin(t * 22) * 0.28 * (1 - frac(t / 1.6) / 0.6) : 0; at(g, 0, -34, ring, 1, () => { circle(g, sin(t * 22) * ring * 12, 66, 7, INK); path(g, 'M0 0 C22 0 26 18 27 38 L34 54 H-34 L-27 38 C-26 18 -22 0 0 0Z', c, INK, 4); circle(g, 0, -2, 5, c, INK, 4) }); circle(g, 26, -28, 12, '#FF3B4E', '#FFFFFF', 3); label(g, '1', -27.5, 14, 'rgba(0,0,0,0)'); g.fillStyle = '#FFFFFF'; g.fillText('1', 26, -27.5) } },
  { id: 'zap', name: 'Lightning', category: 'Callouts', color: '#FFE14D', draw: (g, t, c) => { line(g); const f = frac(t * 1.3); const flash = f < 0.12 || (f > 0.2 && f < 0.28); if (flash) circle(g, 0, 0, 46, 'rgba(255,240,160,0.35)'); at(g, 0, 0, 0.08, flash ? 1.08 : 1, () => path(g, BOLT, flash ? '#FFFFFF' : c, INK, 4)) } },
  { id: 'warning', name: 'Heads Up', category: 'Callouts', color: '#FFC23D', draw: (g, t, c) => at(g, 0, 2, 0, 1 + beat(t, 1) * 0.07, () => { line(g); path(g, 'M0 -36 L40 32 H-40Z', c, INK, 6); path(g, 'M0 -12 V10', undefined, INK, 8); circle(g, 0, 22, 4.5, INK) }) },
  { id: 'question', name: 'Question', category: 'Callouts', color: '#7C5CFF', draw: (g, t, c) => at(g, 0, -Math.abs(sin(t * 4)) * 6, sin(t * 4) * 0.1, 1, () => { circle(g, 0, 0, 36, c, '#FFFFFF', 5); label(g, '?', 3, 52, '#FFFFFF') }) },
  { id: 'check', name: 'Check Mark', category: 'Callouts', color: '#2FCB71', draw: (g, t, c) => { line(g); const p = frac(t / 2.4) * 3; at(g, 0, 0, 0, clamp(p * 3) + beat(t, 1 / 2.4) * 0.12, () => circle(g, 0, 0, 36, c)); g.setLineDash([70 * clamp(p * 2 - 0.5), 200]); path(g, 'M-17 1 L-5 14 L19 -12', undefined, '#FFFFFF', 8); g.setLineDash([]) } },
  { id: 'cross', name: 'Cross Mark', category: 'Callouts', color: '#FF3B4E', draw: (g, t, c) => { line(g); const p = frac(t / 2.4) * 3; circle(g, 0, 0, 36 * clamp(p * 3), c); g.setLineDash([46 * clamp(p * 2.4 - 0.6), 200]); path(g, 'M-14 -14 L14 14', undefined, '#FFFFFF', 8); g.setLineDash([46 * clamp(p * 2.4 - 1.2), 200]); path(g, 'M14 -14 L-14 14', undefined, '#FFFFFF', 8); g.setLineDash([]) } },
  { id: 'new-tag', name: 'New Badge', category: 'Callouts', color: '#FF3D6E', draw: (g, t, c) => at(g, 0, 0, sin(t * 2.5) * 0.08, 1, () => { star(g, 0, 0, 44, 37, 16, t * 0.4, c); label(g, 'NEW', 1, 25, '#FFFFFF') }) },
  { id: 'sale', name: 'Sale Tag', category: 'Callouts', color: '#FF7A2F', draw: (g, t, c) => at(g, -24, -24, sin(t * 2.6) * 0.14, 1, () => { line(g); path(g, 'M-12 4 L4 -12 H36 L66 18 Q72 24 66 30 L30 66 Q24 72 18 66 L-12 36Z', c, '#FFFFFF', 4); circle(g, 8, 8, 5, '#FFFFFF'); at(g, 32, 32, Math.PI / 4, 1, () => label(g, 'SALE', 0, 18, '#FFFFFF')) }) }
]

/** A rounded app-style tile with an original symbol; deliberately no real brand marks. */
const tile = (g: G, t: number, c: string, fn: () => void) =>
  at(g, 0, 0, 0, 1 + beat(t, 0.8) * 0.06, () => {
    line(g)
    const grad = g.createLinearGradient(-36, -36, 36, 36)
    grad.addColorStop(0, c)
    grad.addColorStop(1, INK)
    box(g, -37, -37, 74, 74, 20)
    g.fillStyle = c
    g.fill()
    g.globalAlpha = 0.28
    g.fillStyle = grad
    g.fill()
    g.globalAlpha = 1
    fn()
  })

const social: StickerArt[] = [
  { id: 'like', name: 'Like Counter', category: 'Social', popular: true, color: '#FF3D6E', draw: (g, t, c) => { line(g); box(g, -44, -20, 88, 40, 20, '#FFFFFF'); at(g, -22, 0, 0, 0.42 + beat(t, 1) * 0.07, () => path(g, HEART, c)); g.font = '800 21px Inter, "Segoe UI", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = INK; g.fillText(String(100 + (Math.floor(t * 6) % 900)), 14, 1) } },
  { id: 'subscribe', name: 'Subscribe Button', category: 'Social', color: '#F03A47', draw: (g, t, c) => { line(g); const p = frac(t / 3); const done = p > 0.5; const press = Math.max(0, 1 - Math.abs(p - 0.5) * 16); at(g, 0, 0, 0, 1 - press * 0.1, () => { box(g, -47, -16, 94, 32, 8, done ? '#5B5E68' : c); label(g, done ? 'SUBSCRIBED' : 'SUBSCRIBE', 1, done ? 12.5 : 14, '#FFFFFF') }); const q = clamp(1 - Math.abs(p - 0.5) * 4); at(g, 24 + (1 - q) * 20, 10 + (1 - q) * 34, 0, 0.5, () => path(g, 'M0 0 L0 46 L11 36 L19 54 L28 50 L20 32 L35 32 Z', '#FFFFFF', INK, 4)) } },
  { id: 'follow', name: 'Follow Plus', category: 'Social', color: '#4DA3FF', draw: (g, t, c) => tile(g, t, c, () => { circle(g, -6, -9, 11, '#FFFFFF'); path(g, 'M-26 24 Q-26 6 -6 6 Q14 6 14 24Z', '#FFFFFF'); at(g, 21, -12, frac(t / 2) < 0.25 ? frac(t / 2) * 4 * Math.PI : 0, 1, () => path(g, 'M-8 0 H8 M0 -8 V8', undefined, '#FFFFFF', 5)) }) },
  { id: 'heart', name: 'Love', category: 'Social', color: '#FF4D6D', draw: (g, t, c) => { for (let i = 0; i < 5; i++) { const p = frac(t * 0.5 + i / 5); g.globalAlpha = 1 - p; at(g, sin(i * 2.4 + p * 5) * 24, 10 - p * 52, sin(p * 6 + i) * 0.3, 0.22 + (i % 2) * 0.1, () => path(g, HEART, c)) } g.globalAlpha = 1; at(g, 0, 6, 0, 1 + beat(t, 1.1) * 0.12, () => path(g, HEART, c, '#FFFFFF', 3.5)) } },
  { id: 'share', name: 'Share', category: 'Social', color: '#2FCB71', draw: (g, t, c) => tile(g, t, c, () => { path(g, 'M-14 0 L14 -15 M-14 0 L14 15', undefined, '#FFFFFF', 5); const p = frac(t * 0.9); circle(g, -14 + 28 * p, -15 * p, 3, c); for (const [x, y] of [[-15, 0], [15, -16], [15, 16]]) circle(g, x, y, 8, '#FFFFFF') }) },
  { id: 'camera', name: 'Photo Tile', category: 'Social', color: '#C04DFF', draw: (g, t, c) => tile(g, t, c, () => { box(g, -23, -14, 46, 32, 7, undefined, '#FFFFFF', 5); path(g, 'M-9 -15 L-5 -22 H5 L9 -15', undefined, '#FFFFFF', 5); circle(g, 0, 2, 8.5, undefined, '#FFFFFF', 5); if (frac(t / 1.8) < 0.08) circle(g, 16, -8, 9, '#FFFFFF') }) },
  { id: 'play', name: 'Play Tile', category: 'Social', color: '#FF4040', draw: (g, t, c) => tile(g, t, c, () => path(g, 'M-12 -19 L21 0 L-12 19Z', '#FFFFFF', '#FFFFFF', 5)) },
  { id: 'music', name: 'Music Tile', category: 'Social', color: '#1FC7B6', draw: (g, t, c) => tile(g, t, c, () => { for (let i = 0; i < 5; i++) { const h = 10 + 26 * Math.abs(sin(t * (3 + i * 0.7) + i * 1.3)); box(g, -25 + i * 11, -h / 2, 6.5, h, 3.2, '#FFFFFF') } }) },
  { id: 'live', name: 'Live Badge', category: 'Social', color: '#FF2D3F', draw: (g, t, c) => { box(g, -42, -18, 84, 36, 9, c); g.globalAlpha = 0.35 + 0.65 * wave(t, 0.9); circle(g, -25, 0, 7, '#FFFFFF'); g.globalAlpha = 1; g.font = '800 23px Inter, "Segoe UI", Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#FFFFFF'; g.fillText('LIVE', 11, 1.5) } }
]

const seasonal: StickerArt[] = [
  { id: 'flame', name: 'Fire', category: 'Seasonal', popular: true, color: '#FF7A2F', draw: (g, t, c) => { const w = (f: number, a: number) => sin(t * f) * a; path(g, `M0 42 C-34 42 -36 12 -20 -6 C-16 4 -10 4 -9 -4 C-10 -22 ${w(5, 4)} -34 ${4 + w(7, 5)} -46 C10 -26 30 -16 30 12 C30 32 18 42 0 42Z`, c); path(g, `M0 42 C-20 42 -20 20 -9 10 C-6 16 -2 14 -2 8 C-2 -2 ${2 + w(8, 2)} -8 ${6 + w(9, 3)} -16 C10 -4 18 4 18 20 C18 34 10 42 0 42Z`, '#FFC23D'); path(g, `M1 42 C-8 42 -9 30 -2 ${22 + w(11, 2)} C2 ${14 + w(10, 2)} 10 26 9 33 C8 39 6 42 1 42Z`, '#FFF1B8') } },
  { id: 'sparkles', name: 'Sparkle', category: 'Seasonal', color: '#FFE066', draw: (g, t, c) => { for (const [x, y, r, o] of [[-6, 6, 30, 0], [24, -24, 15, 0.35], [26, 24, 11, 0.7], [-28, -26, 10, 0.5]]) { const k = 0.35 + 0.65 * wave(t * 0.8 + o); path(g, `M${x} ${y - r * k} Q${x} ${y} ${x + r * k * 0.8} ${y} Q${x} ${y} ${x} ${y + r * k} Q${x} ${y} ${x - r * k * 0.8} ${y} Q${x} ${y} ${x} ${y - r * k}Z`, c) } } },
  { id: 'party', name: 'Party Popper', category: 'Seasonal', color: '#FF5FA2', draw: (g, t, c) => { line(g); at(g, -24, 26, -0.1 + beat(t, 0.6) * 0.1, 1, () => { path(g, 'M-14 14 L2 -24 L24 -2Z', c, INK, 3); path(g, 'M-8 4 L4 12 M-3 -8 L14 5', undefined, '#FFFFFF', 3) }); const colors = ['#FFD23F', '#4DA3FF', '#2FCB71', '#FF3B4E', '#C792FF']; for (let i = 0; i < 16; i++) { const p = frac(t * 0.6); const a = -1.5 + (i / 15) * 1.4; const v = 42 + ((i * 13) % 5) * 9; g.globalAlpha = 1 - p * p; at(g, -10 + cos(a) * v * p, 8 + sin(a) * v * p * 1.25 + 34 * p * p, p * 9 + i, 1, () => box(g, -3, -1.8, 6, 3.6, 1, colors[i % 5])) } g.globalAlpha = 1 } },
  { id: 'sun', name: 'Sunny', category: 'Seasonal', color: '#FFC23D', draw: (g, t, c) => { line(g); at(g, 0, 0, t * 0.5, 1, () => { for (let i = 0; i < 10; i++) at(g, 0, 0, (i * TAU) / 10, 1, () => path(g, `M0 -30 V${-39 - (i % 2 ? wave(t) : 1 - wave(t)) * 6}`, undefined, c, 6)) }); circle(g, 0, 0, 22, c); oval(g, -7, -2, 2.6, 3.6, INK); oval(g, 7, -2, 2.6, 3.6, INK); path(g, 'M-8 6 Q0 14 8 6', undefined, INK, 3) } },
  { id: 'snow', name: 'Snowflake', category: 'Seasonal', color: '#9ADBFF', draw: (g, t, c) => { line(g); at(g, 0, 0, t * 0.6, 1, () => { for (let i = 0; i < 6; i++) at(g, 0, 0, (i * TAU) / 6, 1, () => path(g, 'M0 0 V-42 M0 -18 L-9 -27 M0 -18 L9 -27 M0 -30 L-7 -37 M0 -30 L7 -37', undefined, c, 5)); circle(g, 0, 0, 6, '#FFFFFF') }) } },
  { id: 'gift', name: 'Gift Box', category: 'Seasonal', color: '#FF5A5F', draw: (g, t, c) => { line(g); const p = frac(t / 2); const j = p < 0.4 ? sin(p * 40) * 0.05 * (1 - p * 2.5) : 0; at(g, 0, 8, j, 1, () => { box(g, -30, -8, 60, 40, 5, c, INK, 3); box(g, -35, -20, 70, 15, 4, c, INK, 3); g.fillStyle = '#FFE14D'; g.fillRect(-6, -19, 12, 50); path(g, 'M0 -21 C-26 -46 -32 -20 0 -21 C32 -20 26 -46 0 -21Z', '#FFE14D', INK, 3) }) } },
  { id: 'crown', name: 'Crown', category: 'Seasonal', color: '#FFCF33', draw: (g, t, c) => at(g, 0, -wave(t, 0.7) * 5, sin(t * 2) * 0.07, 1, () => { line(g); path(g, 'M-38 -18 L-18 4 L0 -30 L18 4 L38 -18 L30 28 H-30Z', c, INK, 4); for (const [x, y, f] of [[-38, -20, '#FF5A5F'], [0, -33, '#4DA3FF'], [38, -20, '#2FCB71']] as const) circle(g, x, y, 5, f, INK, 3); path(g, 'M-28 18 H28', undefined, INK, 3); const s = frac(t / 2); if (s < 0.25) star(g, 14, -2, 12 * sin(s * 4 * Math.PI), 3, 4, 0, '#FFFFFF') }) },
  { id: 'rocket', name: 'Rocket', category: 'Seasonal', color: '#C792FF', draw: (g, t, c) => at(g, sin(t * 30) * 0.7, sin(t * 2) * 4, 0.6, 1, () => { line(g); const f = 12 + wave(t, 7) * 12; path(g, `M-9 24 Q0 ${34 + f} 9 24Z`, '#FF7A2F'); path(g, `M-5 24 Q0 ${27 + f * 0.6} 5 24Z`, '#FFE14D'); path(g, 'M-14 8 L-26 28 L-10 22Z M14 8 L26 28 L10 22Z', c, INK, 3); path(g, 'M0 -44 C18 -26 18 6 11 24 H-11 C-18 6 -18 -26 0 -44Z', '#FFFFFF', INK, 3.5); circle(g, 0, -10, 8, '#4DA3FF', INK, 3) }) },
  { id: 'balloon', name: 'Balloons', category: 'Seasonal', color: '#FF4D6D', draw: (g, t, c) => { line(g); for (const [x, y, col, o] of [[-20, -4, '#4DA3FF', 1], [20, -8, '#FFD23F', 2], [0, -16, c, 0]] as const) { const dx = x + sin(t * 1.5 + o) * 3; const dy = y + sin(t * 1.9 + o * 2) * 3; path(g, `M${dx} ${dy + 20} Q${dx * 0.3} 30 0 46`, undefined, 'rgba(255,255,255,0.8)', 1.8); oval(g, dx, dy, 15, 19, col); oval(g, dx - 5, dy - 7, 3, 5, 'rgba(255,255,255,0.55)', 0.4) } } },
  { id: 'leaf', name: 'Falling Leaves', category: 'Seasonal', color: '#E8803A', draw: (g, t, c) => { line(g); for (let i = 0; i < 5; i++) { const p = frac(t * 0.28 + i / 5); g.globalAlpha = Math.min(1, sin(p * Math.PI) * 2); at(g, -32 + i * 16 + sin(p * 9 + i) * 9, -46 + p * 92, sin(p * 7 + i) * 1.1, 0.5 + (i % 3) * 0.12, () => { path(g, 'M0 -24 C22 -12 18 14 0 22 C-18 14 -22 -12 0 -24Z', i % 2 ? '#D9572B' : c); path(g, 'M0 -18 V30', undefined, 'rgba(70,30,10,0.6)', 2.5) }) } g.globalAlpha = 1 } },
  { id: 'confetti', name: 'Confetti Rain', category: 'Seasonal', color: '#FFD23F', draw: (g, t, c) => { const colors = [c, '#FF5FA2', '#4DA3FF', '#2FCB71', '#C792FF']; for (let i = 0; i < 34; i++) { const p = frac(t * (0.3 + (i % 4) * 0.07) + i * 0.137); g.globalAlpha = Math.min(1, sin(p * Math.PI) * 3); at(g, -46 + ((i * 29) % 92) + sin(p * 8 + i) * 4, -48 + p * 96, p * 12 + i, 1, () => { g.scale(1, cos(p * 20 + i)); box(g, -3.4, -2, 6.8, 4, 0.8, colors[i % 5]) }) } g.globalAlpha = 1 } }
]

export const STICKERS: StickerArt[] = [...emoji, ...arrows, ...shapes, ...callouts, ...social, ...seasonal]
