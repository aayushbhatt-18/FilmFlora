/** Split-screen layouts: panels as fractions of the frame. Panels may be given a gap when applied. */

export interface Panel {
  x: number
  y: number
  w: number
  h: number
}
export interface SplitLayout {
  id: string
  name: string
  panels: Panel[]
}

const cols = (...w: number[]): Panel[] => w.map((v, i) => ({ x: w.slice(0, i).reduce((a, b) => a + b, 0), y: 0, w: v, h: 1 }))
const turn = (p: Panel): Panel => ({ x: p.y, y: p.x, w: p.h, h: p.w })
const grid = (c: number, r: number): Panel[] => Array.from({ length: c * r }, (_, i) => ({ x: (i % c) / c, y: Math.floor(i / c) / r, w: 1 / c, h: 1 / r }))

export const SPLIT_LAYOUTS: SplitLayout[] = [
  { id: '2-cols', name: 'Side by Side', panels: cols(0.5, 0.5) },
  { id: '2-rows', name: 'Stacked', panels: cols(0.5, 0.5).map(turn) },
  { id: '2-wide', name: 'Main and Side', panels: cols(2 / 3, 1 / 3) },
  { id: '2-pip', name: 'Picture in Picture', panels: [{ x: 0, y: 0, w: 1, h: 1 }, { x: 0.68, y: 0.64, w: 0.28, h: 0.3 }] },
  { id: '3-cols', name: 'Three Columns', panels: cols(1 / 3, 1 / 3, 1 / 3) },
  { id: '3-rows', name: 'Three Rows', panels: cols(1 / 3, 1 / 3, 1 / 3).map(turn) },
  { id: '3-left', name: 'Big Left', panels: [{ x: 0, y: 0, w: 0.6, h: 1 }, { x: 0.6, y: 0, w: 0.4, h: 0.5 }, { x: 0.6, y: 0.5, w: 0.4, h: 0.5 }] },
  { id: '3-top', name: 'Big Top', panels: [{ x: 0, y: 0, w: 1, h: 0.6 }, { x: 0, y: 0.6, w: 0.5, h: 0.4 }, { x: 0.5, y: 0.6, w: 0.5, h: 0.4 }] },
  { id: '4-grid', name: 'Four Grid', panels: grid(2, 2) },
  { id: '4-cols', name: 'Four Columns', panels: cols(0.25, 0.25, 0.25, 0.25) },
  { id: '4-main', name: 'Main and Three', panels: [{ x: 0, y: 0, w: 0.7, h: 1 }, ...[0, 1, 2].map((i) => ({ x: 0.7, y: i / 3, w: 0.3, h: 1 / 3 }))] },
  { id: '5-mosaic', name: 'Five Mosaic', panels: [{ x: 0, y: 0, w: 0.5, h: 0.55 }, { x: 0.5, y: 0, w: 0.5, h: 0.55 }, ...[0, 1, 2].map((i) => ({ x: i / 3, y: 0.55, w: 1 / 3, h: 0.45 }))] },
  { id: '5-center', name: 'Center Stage', panels: [{ x: 0.25, y: 0, w: 0.5, h: 1 }, { x: 0, y: 0, w: 0.25, h: 0.5 }, { x: 0, y: 0.5, w: 0.25, h: 0.5 }, { x: 0.75, y: 0, w: 0.25, h: 0.5 }, { x: 0.75, y: 0.5, w: 0.25, h: 0.5 }] },
  { id: '6-grid', name: 'Six Grid', panels: grid(3, 2) },
  { id: '6-tall', name: 'Six Tall', panels: grid(2, 3) }
]

/**
 * Position, scale and crop that make a picture (fitted into the frame at
 * `fitW`×`fitH`) fill a panel completely. `gap` is in frame pixels.
 */
export function panelProps(p: Panel, frame: { width: number; height: number }, fitW: number, fitH: number, gap: number): Record<string, number> {
  // Outer edges get the whole gap, inner ones half from each side, so all gaps look equal.
  const edge = (v: number) => (v < 1e-6 || v > 1 - 1e-6 ? gap : gap / 2)
  const x0 = p.x * frame.width + edge(p.x)
  const y0 = p.y * frame.height + edge(p.y)
  const x1 = (p.x + p.w) * frame.width - edge(p.x + p.w)
  const y1 = (p.y + p.h) * frame.height - edge(p.y + p.h)
  const w = Math.max(2, x1 - x0)
  const h = Math.max(2, y1 - y0)
  const s = Math.max(w / fitW, h / fitH)
  const cx = Math.max(0, (1 - w / (fitW * s)) / 2) * 100
  const cy = Math.max(0, (1 - h / (fitH * s)) / 2) * 100
  return { posX: (x0 + x1) / 2 - frame.width / 2, posY: (y0 + y1) / 2 - frame.height / 2, scale: s * 100, rotation: 0, cropL: cx, cropR: cx, cropT: cy, cropB: cy }
}
