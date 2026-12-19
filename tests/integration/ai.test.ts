import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { blobOf } from '@engine/ai/mask'
import { matteFrameAt, readMatteIndex } from '@engine/ai/matteFile'
import { findCuts } from '@engine/ai/scenes'
import { transcribe } from '../../src/main/ai/speech'
import { listVoices, speakToFile } from '../../src/main/ai/tts'
import { findSubjects, makeMatte, objectMask } from '../../src/main/ai/vision'
import { analyze } from '../../src/main/media/analysis'
import { run } from '../../src/main/media/process'
import { bins, makeMovingObject, makeTempDir, removeDir } from '../helpers/fixtures'
import { haveModels, modelFiles } from '../helpers/models'

let dir: string
let object: string
const probe = { width: 1280, height: 720, fps: 30, duration: 3 }
/** Centre of the moving object of the fixture. */
const at = (t: number) => ({ x: (200 + t * 220 + 80) / 1280, y: (280 + 120 * Math.sin(t * 2) + 80) / 720 })
const source = () => ({ ffmpeg: bins().ffmpeg, file: object, probe })

beforeAll(async () => {
  dir = await makeTempDir('filmflora-ai-')
  object = await makeMovingObject(join(dir, 'object.mp4'), '200+t*220', '280+120*sin(t*2)')
})
afterAll(() => removeDir(dir))

async function readMatte(d: string) {
  const i = await readFile(join(d, 'index.bin'))
  const index = readMatteIndex(i.buffer.slice(i.byteOffset, i.byteOffset + i.length))
  const data = await readFile(join(d, 'matte.bin'))
  return { index, frame: (t: number) => {
    const k = matteFrameAt(index, t)
    return { w: index.w, h: index.h, d: new Uint8Array(inflateRawSync(data.subarray(index.offsets[k], index.offsets[k + 1]))) }
  } }
}

describe('scene detection', () => {
  it('finds exactly the cuts of an edited video', async () => {
    const out = join(dir, 'cuts.mp4')
    const parts = ['testsrc2=s=640x360:r=30:d=2', 'mandelbrot=s=640x360:r=30:end_scale=0.3,trim=duration=1.5', 'gradients=s=640x360:r=30:d=2:speed=0.02:seed=3', 'smptebars=s=640x360:r=30:d=1.5']
    await run(bins().ffmpeg, ['-v', 'error', '-y', ...parts.flatMap((p) => ['-f', 'lavfi', '-i', p]), '-filter_complex', `${parts.map((_, i) => `[${i}]setsar=1,format=yuv420p[v${i}]`).join(';')};[v0][v1][v2][v3]concat=n=4`, '-c:v', 'libx264', '-preset', 'ultrafast', out])
    const r = await analyze({ ffmpeg: bins().ffmpeg, file: out, probe: { width: 640, height: 360, fps: 30, duration: 7 }, spec: { kind: 'scenes', from: 0, to: 7 } })
    expect(r.data.length / 4).toBeGreaterThanOrEqual(209)
    expect(findCuts(r.data, r.fps, 50)).toEqual([60, 105, 165])
  })
})

describe('text to speech', () => {
  it('speaks with a voice of the system', async () => {
    const voices = await listVoices()
    if (voices.length === 0) return
    const out = join(dir, 'say it.wav')
    await speakToFile('Hello "world"; $(rm -rf) & good-bye ünïcode', voices[0].id, 1.2, out)
    expect((await readFile(out)).subarray(0, 4).toString()).toBe('RIFF')
    await expect(speakToFile('x', 'system:nobody', 1, out)).rejects.toThrow('not available')
  })
})

describe.skipIf(!haveModels('speech-tiny'))('captions', () => {
  it('transcribes speech with word times', async () => {
    const voices = await listVoices()
    const wav = join(dir, 'speech.wav')
    await speakToFile('Welcome to the video editor. Today we will cut a clip, add some music, and export the result.', voices[0].id, 1, wav)
    const r = await transcribe(bins().ffmpeg, wav, [], join(dir, 'speech.16k'), modelFiles('speech-tiny')[0], { model: 'speech-tiny', language: 'auto', translate: false })
    expect(r.language).toBe('en')
    expect(r.words.map((w) => w.text).join(' ').toLowerCase()).toContain('today we will cut a clip, add some music')
    for (const [i, w] of r.words.entries()) {
      expect(w.end).toBeGreaterThanOrEqual(w.start)
      if (i) expect(w.start).toBeGreaterThanOrEqual(r.words[i - 1].start)
    }
  })
})

describe.skipIf(!haveModels('object'))('smart cutout', () => {
  it('cuts out the clicked object and follows it both ways', async () => {
    const [encoder, decoder] = modelFiles('object')
    const c = at(1.5)
    const points = [{ ...c, keep: true }, { x: c.x - 0.04, y: c.y + 0.07, keep: true }, { x: c.x + 0.04, y: c.y - 0.07, keep: true }]
    const m = await objectMask(source(), { encoder, decoder }, 1.5, points)
    const b = blobOf({ w: m.w, h: m.h, d: m.data })!
    expect(Math.abs(b.x - c.x)).toBeLessThan(0.02)
    expect(b.w).toBeCloseTo(0.125, 1)
    const out = join(dir, 'cut')
    await mkdir(out)
    const seen: number[] = []
    await makeMatte(source(), { kind: 'object', from: 1, to: 2, at: 1.5, points }, { object: { encoder, decoder } }, out, { onProgress: (p) => seen.push(p) })
    const { index, frame } = await readMatte(out)
    expect(index).toMatchObject({ first: 30, count: 30, fps: 30 })
    for (const t of [1, 1.25, 1.5, 1.75, 1.95]) {
      const x = blobOf(frame(t + 0.01))!
      expect(Math.abs(x.x - at(t).x), `x at ${t}`).toBeLessThan(0.02)
      expect(Math.abs(x.y - at(t).y), `y at ${t}`).toBeLessThan(0.03)
      expect(x.area).toBeGreaterThan(0.02)
      expect(x.area).toBeLessThan(0.036)
    }
    expect(seen[seen.length - 1]).toBeGreaterThan(0.9)
  })
})

describe.skipIf(!haveModels('subject'))('finding the subject', () => {
  it('sees where the object is', async () => {
    const r = await findSubjects(source(), modelFiles('subject')[0], 0, 3, 5)
    expect(r.data.length / 5).toBeGreaterThanOrEqual(14)
    for (let i = 0; i < 14; i++) {
      expect(r.data[i * 5 + 4]).toBeGreaterThan(0.3)
      expect(Math.abs(r.data[i * 5] - at(i / 5).x), `sample ${i}`).toBeLessThan(0.05)
    }
  })
})

describe.skipIf(!haveModels('portrait'))('portrait cutout', () => {
  it('separates a (drawn) person from the background', async () => {
    const file = join(dir, 'person.mp4')
    await run(bins().ffmpeg, ['-v', 'error', '-y', '-loop', '1', '-t', '1', '-r', '30', '-i', join(__dirname, '../helpers/person.png'), '-vf', 'scale=1280:720,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', file])
    const out = join(dir, 'portrait')
    await makeMatte({ ...source(), file }, { kind: 'portrait', from: 0, to: 0.5 }, { portrait: modelFiles('portrait')[0] }, out)
    const { index, frame } = await readMatte(out)
    expect(index.count).toBe(15)
    const f = frame(0.2)
    const v = (x: number, y: number) => f.d[Math.floor(y * f.h) * f.w + Math.floor(x * f.w)]
    expect(v(0.5, 0.35)).toBeGreaterThan(200) // face
    expect(v(0.5, 0.85)).toBeGreaterThan(200) // chest
    expect(v(0.08, 0.3)).toBeLessThan(40)
    expect(v(0.92, 0.3)).toBeLessThan(40)
  })
})
