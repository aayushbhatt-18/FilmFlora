import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ModelSpec } from '@shared/ai'
import { blobOf, corePoints, deflicker, formatCut, overlap, parseCut, resample, type Gray } from '@engine/ai/mask'
import { matteFrameAt, readMatteIndex, writeMatteIndex } from '@engine/ai/matteFile'
import { reframePath } from '@engine/ai/reframe'
import { findCuts, pickHighlights, SCENE_VALUES, SceneMeter } from '@engine/ai/scenes'
import { ModelStore } from '../../src/main/ai/models'
import { joinWords } from '../../src/main/ai/speech'

const disc = (w: number, h: number, cx: number, cy: number, r: number): Gray => {
  const d = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if ((x - cx) ** 2 + (y - cy) ** 2 <= r * r) d[y * w + x] = 255
  return { w, h, d }
}

describe('masks', () => {
  it('finds points well inside and apart from each other', () => {
    const m = disc(200, 100, 60, 50, 30)
    const p = corePoints(m, 3)
    expect(p).toHaveLength(3)
    for (const q of p) expect(Math.hypot(q.x * 200 - 60, q.y * 100 - 50)).toBeLessThan(25)
    expect(Math.hypot((p[0].x - p[1].x) * 200, (p[0].y - p[1].y) * 100)).toBeGreaterThan(8)
    expect(corePoints({ w: 10, h: 10, d: new Uint8Array(100) }, 3)).toEqual([])
  })
  it('measures blobs, overlap, and removes flicker', () => {
    const a = disc(200, 100, 60, 50, 30)
    const b = blobOf(a)!
    expect(b.x).toBeCloseTo(60.5 / 200, 2)
    expect(b.w).toBeCloseTo(60 / 200, 1)
    expect(overlap(a, a)).toBe(1)
    expect(overlap(a, disc(200, 100, 160, 50, 30))).toBe(0)
    const off = new Uint8Array(a.d.length)
    expect(deflicker(a.d, off, a.d)).toEqual(a.d)
    expect(deflicker(a.d, off, off)).toEqual(off)
  })
  it('resamples a part', () => {
    const src = Float32Array.from({ length: 64 }, (_, i) => i % 8)
    const out = new Float32Array(16)
    resample(src, 8, { x: 0, y: 0, w: 4, h: 8 }, 4, 4, (i, v) => (out[i] = v))
    expect([...out.slice(0, 4)]).toEqual([0, 1, 2, 3])
  })
  it('stores clicks and matte indexes', () => {
    const pts = [{ x: 0.25, y: 0.5, keep: true }, { x: 0.75, y: 0.1, keep: false }]
    expect(parseCut(formatCut(1.5, pts))).toEqual({ at: 1.5, points: pts })
    expect(parseCut('')).toBeNull()
    expect(parseCut(formatCut(1, [pts[1]]))).toBeNull()
    const idx = readMatteIndex(writeMatteIndex({ w: 512, h: 288, fps: 29.97, first: 30, offsets: Uint32Array.of(0, 10, 25) }).buffer)
    expect(idx).toMatchObject({ w: 512, h: 288, fps: 29.97, first: 30, count: 2 })
    expect(matteFrameAt(idx, 30.5 / 29.97)).toBe(0)
    expect(matteFrameAt(idx, 31.5 / 29.97)).toBe(1)
    expect(matteFrameAt(idx, 9)).toBe(1)
    expect(() => readMatteIndex(new ArrayBuffer(40))).toThrow()
  })
})

describe('scenes', () => {
  // Measurements as the meter makes them: quiet, with cuts at 60 and 150 and a burst of action 90–110.
  const track = () => {
    const d = new Float32Array(300 * SCENE_VALUES)
    for (let i = 0; i < 300; i++) d.set([0.01 + (i >= 90 && i < 110 ? 0.3 : 0), i >= 200 && i < 260 ? 0.5 : 0.05, 0.3, 0.5], i * SCENE_VALUES)
    d[60 * SCENE_VALUES] = 0.8
    d[150 * SCENE_VALUES] = 0.3
    return d
  }
  it('finds cuts, but not fast action', () => {
    expect(findCuts(track(), 30, 60)).toEqual([60, 150])
    expect(findCuts(track(), 30, 10)).toEqual([60])
  })
  it('measures a change of picture higher than a pan', () => {
    const w = 64
    const h = 36
    const frame = (f: (x: number, y: number) => number) => Uint8Array.from({ length: w * h * 3 }, (_, i) => f(((i / 3) | 0) % w, ((i / 3) | 0) / w | 0))
    const pattern = (x: number, y: number) => (Math.sin(x * 0.3) + Math.cos(y * 0.4)) * 50 + 120
    const pan = new SceneMeter(w, h)
    pan.next(frame(pattern))
    const a = pan.next(frame((x, y) => pattern(x + 5, y)))
    const cut = new SceneMeter(w, h)
    cut.next(frame(pattern))
    const b = cut.next(frame((x, y) => (x > y ? 240 : 20)))
    expect(a[0]).toBeLessThan(0.15)
    expect(b[0]).toBeGreaterThan(0.5)
  })
  it('picks the lively part for a highlight and fills the target length', () => {
    const m = pickHighlights({ data: track(), fps: 30, cuts: [60, 150], target: 2 })
    expect(m.reduce((s, x) => s + x.to - x.from, 0)).toBeCloseTo(2, 1)
    for (const x of m) expect(x.from).toBeGreaterThan(6)
    const loud = pickHighlights({ data: new Float32Array(300 * SCENE_VALUES).fill(0.3), fps: 30, cuts: [], loud: (t) => (t >= 3 && t < 5 ? 1 : 0), target: 2 })
    expect(loud[0].from).toBeGreaterThanOrEqual(2.5)
    expect(loud[0].to).toBeLessThanOrEqual(5.5)
    expect(pickHighlights({ data: track(), fps: 30, cuts: [], target: 60 })).toEqual([{ from: 0, to: 10 }])
  })
})

describe('auto reframe', () => {
  const subject = (f: (i: number) => [number, number, number]) => ({ rate: 5, from: 0, data: Float32Array.from(Array.from({ length: 50 }, (_, i) => f(i)).flatMap(([x, y, c]) => [x, y, 0.2, 0.5, c])) })
  it('follows the subject, stays inside the picture and jumps at cuts', () => {
    const [a, b] = reframePath(subject((i) => [i < 25 ? 0.1 + i * 0.03 : 0.2, 0.5, 1]), [5], 0.316, 1, 'Normal')
    expect(a[0].x).toBeCloseTo(0.158 + 0, 1)
    expect(a[a.length - 1].x).toBeGreaterThan(0.7)
    expect(Math.min(...a.map((p) => p.x))).toBeGreaterThanOrEqual(0.158 - 1e-9)
    expect(new Set(b.map((p) => p.x)).size).toBe(1)
    expect(b[0].x).toBeCloseTo(0.2, 2)
    expect(a.every((p) => p.y === 0.5)).toBe(true)
  })
  it('stays in the middle when nothing is recognised', () => {
    expect(reframePath(subject(() => [0.9, 0.5, 0]), [], 0.3, 1, 'Fast')[0].every((p) => p.x === 0.5)).toBe(true)
  })
})

describe('transcripts', () => {
  it('joins pieces into words and leaves sounds out', () => {
    const seg = (text: string, t0: number, t1: number) => ({ text, t0, t1 })
    expect(joinWords([seg('', 0, 100), seg(' Hel', 100, 300), seg('lo', 300, 500), seg(',', 500, 520), seg(' world', 600, 900), seg('.', 900, 950), seg(' [Music]', 1000, 2000)])).toEqual([
      { text: 'Hello,', start: 0.1, end: 0.5 },
      { text: 'world.', start: 0.6, end: 0.9 }
    ])
    expect(joinWords([seg('你', 0, 100), seg('好', 100, 200), seg('。', 200, 210)]).map((w) => w.text)).toEqual(['你', '好。'])
  })
})

describe('model downloads', () => {
  const body = randomBytes(600_000)
  let dir: string
  let server: Server
  let url: string
  let ranges: (string | undefined)[]
  let mode: 'ok' | 'cut' | 'bad' | 'slow' | '500'
  const spec = (): ModelSpec => ({ id: 'subject', name: 'Test', about: '', license: '', source: '', files: [{ name: 'm.onnx', url, bytes: body.length, sha256: createHash('sha256').update(body).digest('hex') }] })
  const store = () => new ModelStore(dir, (u, i) => fetch(u, i), [spec()])
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ff-models-'))
    ranges = []
    mode = 'ok'
    server = createServer((req, res) => {
      ranges.push(req.headers.range)
      if (mode === '500') return void res.writeHead(500).end()
      const from = Number(/bytes=(\d+)-/.exec(req.headers.range ?? '')?.[1] ?? 0)
      const data = mode === 'bad' ? Buffer.alloc(body.length, 7) : body.subarray(from)
      res.writeHead(from ? 206 : 200, { 'content-length': data.length })
      if (mode === 'cut') return void res.write(data.subarray(0, 200_000), () => setTimeout(() => res.destroy(), 50))
      if (mode === 'slow') return void res.write(data.subarray(0, 100_000))
      res.end(data)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/m`
  })
  afterEach(async () => {
    server.closeAllConnections()
    await new Promise((r) => server.close(r))
    await rm(dir, { recursive: true, force: true })
  })

  it('downloads, checks, reports progress and removes', async () => {
    const s = store()
    expect(await s.list()).toEqual([{ id: 'subject', installed: false }])
    await expect(s.paths('subject')).rejects.toThrow('not been downloaded')
    let p = 0
    await s.download('subject', { onProgress: (x) => (p = x) })
    expect(p).toBe(1)
    expect(await readFile((await s.paths('subject'))[0])).toEqual(body)
    await s.remove('subject')
    expect(await readdir(dir)).toEqual([])
  })
  it('continues after a lost connection', async () => {
    const s = store()
    mode = 'cut'
    await expect(s.download('subject')).rejects.toThrow('connection was lost')
    const had = (await stat(join(dir, 'm.onnx.part'))).size
    expect(had).toBeGreaterThan(0)
    mode = 'ok'
    await s.download('subject')
    expect(ranges[1]).toBe(`bytes=${had}-`)
    expect(await readFile(join(dir, 'm.onnx'))).toEqual(body)
  })
  it('deletes damaged files, reports server errors and can be canceled', async () => {
    const s = store()
    mode = 'bad'
    await expect(s.download('subject')).rejects.toThrow('damaged')
    expect(await readdir(dir)).toEqual([])
    mode = '500'
    await expect(s.download('subject')).rejects.toThrow('(500)')
    mode = 'slow'
    const abort = new AbortController()
    setTimeout(() => abort.abort(), 150)
    await expect(s.download('subject', { signal: abort.signal })).rejects.toThrow('Canceled')
    await writeFile(join(dir, 'm.onnx.part'), Buffer.alloc(body.length + 5))
    mode = 'ok'
    await s.download('subject')
    expect((await s.list())[0].installed).toBe(true)
  })
})
