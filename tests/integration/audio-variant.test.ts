import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { MediaJobUpdate } from '@shared/media'
import { importPaths } from '../../src/main/media/importer'
import { pitchFilters, pitchShift } from '../../src/main/media/audioVariant'
import { MediaPipeline } from '../../src/main/media/pipeline'
import { run } from '../../src/main/media/process'
import { bins, makeTempDir, removeDir } from '../helpers/fixtures'

let dir: string
let pipe: MediaPipeline
let id: string
const onDisk = (url: string) => join(dir, 'cache', ...url.replace('ffmedia://cache/', '').split('/'))
const read = async (url: string) => {
  const b = await readFile(onDisk(url))
  return new Int16Array(b.buffer, b.byteOffset, b.length / 2)
}
/** The frequency near `around` (within 10 Hz) that is strongest over [a, b) seconds. Hiss doesn't disturb it. */
const freq = (x: Int16Array, a: number, b: number, around: number) => {
  let best = 0
  let found = 0
  for (let f = around - 10; f <= around + 10; f += 0.5) {
    const c = 2 * Math.cos((2 * Math.PI * f) / 48000)
    let p = 0
    let q = 0
    for (let i = a * 48000; i < b * 48000; i++) [p, q] = [x[i] + c * p - q, p]
    const power = p * p + q * q - c * p * q
    if (power > best) [best, found] = [power, f]
  }
  return found
}
const rms = (x: Int16Array, a: number, b: number) => {
  let s = 0
  for (let i = Math.round(a * 48000); i < b * 48000; i++) s += x[i] ** 2
  return Math.sqrt(s / ((b - a) * 48000))
}

const expectShifted = (x: Int16Array, pitch: number) => {
  const wanted = 440 * 2 ** (pitch / 12)
  expect(Math.abs(freq(x, 1.5, 2.5, wanted) - wanted)).toBeLessThan(2)
  // The tone still starts at 1 s and ends at 3 s (within 25 ms).
  expect(rms(x, 0.9, 0.975)).toBeLessThan(2500)
  expect(rms(x, 1.025, 1.1)).toBeGreaterThan(5000)
  expect(rms(x, 2.9, 2.975)).toBeGreaterThan(5000)
  expect(rms(x, 3.03, 3.1)).toBeLessThan(2500)
}

beforeAll(async () => {
  dir = await makeTempDir('filmflora-variant-')
  const file = join(dir, 'tone.wav')
  // 2 s of 440 Hz that starts after 1 s of near silence, plus constant hiss.
  await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*440*t)*gte(t,1)*lt(t,3)':d=4:s=48000", '-f', 'lavfi', '-i', 'anoisesrc=d=4:a=0.02:seed=3:r=48000', '-filter_complex', 'amix=inputs=2:normalize=0', '-ac', '1', file])
  let ready = false
  pipe = new MediaPipeline({ binaries: bins(), cacheRoot: join(dir, 'cache'), emit: (u: MediaJobUpdate) => void (u.kind === 'waveform' && u.status === 'done' && (ready = true)) })
  const { imported } = await importPaths(bins().ffprobe, [file])
  id = imported[0].id
  pipe.register(imported[0])
  pipe.start(id, 'off')
  while (!ready) await new Promise((r) => setTimeout(r, 50))
})
afterAll(async () => {
  pipe.dispose()
  await removeDir(dir)
})

describe('audio variants', () => {
  it.each([12, -12, -5, 2.37])('shifts pitch by %s semitones and keeps the timing', async (pitch) => {
    const v = await pipe.audioVariant(id, { pitch, denoise: 0 })
    const x = await read(v.url)
    expect(v.frames).toBe(4 * 48000)
    expect(x.length).toBe(4 * 48000)
    expectShifted(x, pitch)
  })
  // FFmpeg's macOS build has no Rubber Band: the app then uses the second method.
  it.each([12, -12, -5, 2.37])('shifts pitch by %s semitones without Rubber Band too', async (pitch) => {
    const out = join(dir, 'plain.pcm')
    const { url } = await pipe.audioVariant(id, { pitch, denoise: 0 })
    await pitchShift(bins().ffmpeg, onDisk(url.replace(/variant[a-z]*/, 'audio')), out, 1, pitch, 4 * 48000, undefined, ['no_such_filter', pitchFilters(pitch)[1]])
    const b = await readFile(out)
    const x = new Int16Array(b.buffer, b.byteOffset, b.length / 2)
    expect(x.length).toBe(4 * 48000)
    expectShifted(x, pitch)
  })
  it('denoises: hiss drops, length stays, and a second request comes from the cache', async () => {
    const v = await pipe.audioVariant(id, { pitch: 0, denoise: 100 })
    const x = await read(v.url)
    const original = await read(v.url.replace(/variant[a-z]*/, 'audio'))
    expect(x.length).toBe(original.length)
    expect(rms(x, 3.4, 3.9)).toBeLessThan(rms(original, 3.4, 3.9) * 0.3)
    const half = await pipe.audioVariant(id, { pitch: 0, denoise: 50 })
    expect(rms(await read(half.url), 3.4, 3.9)).toBeGreaterThan(rms(x, 3.4, 3.9))
    const t0 = performance.now()
    expect((await pipe.audioVariant(id, { pitch: 0, denoise: 100 })).url).toBe(v.url)
    expect(performance.now() - t0).toBeLessThan(50)
  })
})
