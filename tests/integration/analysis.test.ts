import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Stabilizer } from '@engine/motion/stabilize'
import { analyze } from '../../src/main/media/analysis'
import { bins, makeMovingObject, makeShakyVideo, makeTempDir, removeDir } from '../helpers/fixtures'

let dir: string
beforeAll(async () => {
  dir = await makeTempDir('filmflora-analysis-')
})
afterAll(() => removeDir(dir))

const probe = { width: 1280, height: 720, fps: 30, duration: 3 }

describe('video analysis', () => {
  it('measures camera shake and steadies it', async () => {
    const x = (t: number) => 14 * Math.sin(t * 17) + 8 * Math.sin(t * 31)
    const file = await makeShakyVideo(join(dir, 'shaky.mp4'), '14*sin(t*17)+8*sin(t*31)', '10*sin(t*23)')
    const seen: number[] = []
    const r = await analyze({ ffmpeg: bins().ffmpeg, file, probe, spec: { kind: 'motion', from: 0, to: 3 } }, { onProgress: (p) => seen.push(p) })
    if (r.kind !== 'motion') throw new Error('wrong kind')
    expect(r.first).toBe(0)
    expect(r.data.length / 4).toBeGreaterThanOrEqual(89)
    // The camera moving right moves the picture left.
    let pos = 0
    let worst = 0
    for (let i = 1; i < 88; i++) {
      pos += r.data[i * 4] * 720
      worst = Math.max(worst, Math.abs(pos + (x(i / 30) - x(0))))
    }
    expect(worst).toBeLessThan(3)
    const s = new Stabilizer(r, 0.5, 16 / 9)
    const left = Array.from({ length: 80 }, (_, i) => -x((i + 4) / 30) - s.at((i + 4) / 30).dx * 720)
    const swing = Math.max(...left) - Math.min(...left)
    expect(swing).toBeLessThan(8) // of 44 px
    expect(seen.some((p) => p > 0.5)).toBe(true)
  })

  it('follows an object forwards and backwards from the middle', async () => {
    const file = await makeMovingObject(join(dir, 'object.mp4'), '200+t*220', '280+120*sin(t*2)')
    const at = (t: number) => ({ x: (200 + t * 220 + 80) / 1280, y: (280 + 120 * Math.sin(t * 2) + 80) / 720 })
    const c = at(1.5)
    const r = await analyze({ ffmpeg: bins().ffmpeg, file, probe, spec: { kind: 'track', from: 0, at: 1.5, to: 3, box: { x: c.x - 0.0625, y: c.y - 0.111, w: 0.125, h: 0.222 } } })
    expect(r.first).toBe(0)
    const n = r.data.length / 5
    expect(n).toBeGreaterThanOrEqual(89)
    for (let i = 0; i < 89; i++) {
      const p = at(i / 30)
      expect(Math.abs(r.data[i * 5] - p.x) * 1280).toBeLessThan(8)
      expect(Math.abs(r.data[i * 5 + 1] - p.y) * 720).toBeLessThan(8)
      expect(r.data[i * 5 + 2]).toBeCloseTo(1, 1)
    }
  })

  it('can be canceled', async () => {
    const file = join(dir, 'shaky.mp4')
    const abort = new AbortController()
    const p = analyze({ ffmpeg: bins().ffmpeg, file, probe, spec: { kind: 'motion', from: 0, to: 3 } }, { signal: abort.signal })
    setTimeout(() => abort.abort(), 60)
    await expect(p).rejects.toThrow()
  })
})
