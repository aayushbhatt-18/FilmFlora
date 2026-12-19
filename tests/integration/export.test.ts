import { readdir, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_EXPORT, exportPixels, formatInfo, frameBytes, type ExportRequest, type ExportSettings } from '@shared/export'
import { encoderWorks, hardwareEncoders } from '../../src/main/export/hardware'
import { ExportSession } from '../../src/main/export/session'
import { colourFilters, FrameSource } from '../../src/main/export/source'
import { run } from '../../src/main/media/process'
import { bins, makeTempDir, probeStreams, removeDir } from '../helpers/fixtures'

let dir: string
let counted: string
const FRAMES = 90

/** A video whose frame number can be read back from its picture: luma = 16 + frame × 2. */
beforeAll(async () => {
  dir = await makeTempDir('filmflora-export-')
  counted = join(dir, 'counted.mp4')
  await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=black:s=64x64:r=30:d=3,format=yuv420p,geq=lum=16+N*2:cb=128:cr=128`, '-pix_fmt', 'yuv420p', '-color_range', 'tv', '-c:v', 'libx264', '-qp', '0', '-g', '25', '-bf', '2', counted])
})
afterAll(() => removeDir(dir))

describe('source frames', () => {
  const open = () => new FrameSource(bins().ffmpeg, { file: counted, fps: 30, width: 64, height: 64, colour: 'matrix:bt709' })
  const number = (b: ArrayBuffer) => Math.round((new Uint8Array(b)[64 * 32 * 4 + 128] * 219) / 255 / 2)
  it('reads forwards, with skips, repeats and jumps', async () => {
    const s = open()
    for (const n of [0, 1, 2, 2, 5, 11, 12, 70, 71, 20, 21, 89]) expect(number(await s.frame(n)), `frame ${n}`).toBe(n)
    s.close()
  })
  it('answers requests made ahead of time in order', async () => {
    const s = open()
    expect((await Promise.all([10, 11, 12, 13, 14].map((n) => s.frame(n)))).map(number)).toEqual([10, 11, 12, 13, 14])
    s.close()
  })
  it('reads backwards', async () => {
    const s = open()
    const got: number[] = []
    for (let n = 89; n >= 0; n--) got.push(number(await s.frame(n, true)))
    expect(got).toEqual(Array.from({ length: FRAMES }, (_, i) => 89 - i))
    s.close()
  })
  it('keeps the last picture past the end', async () => {
    const s = open()
    expect(number(await s.frame(88))).toBe(88)
    for (const n of [89, 90, 91]) expect(number(await s.frame(n))).toBe(89)
    s.close()
    const late = open()
    expect(number(await late.frame(93))).toBe(89)
    expect(number(await late.frame(95, true))).toBe(89)
    late.close()
  })
  it('explains files that cannot be read', async () => {
    const bad = join(dir, 'bad.mp4')
    await writeFile(bad, 'not a video')
    const s = new FrameSource(bins().ffmpeg, { file: bad, fps: 30, width: 64, height: 64, colour: '' })
    await expect(s.frame(0)).rejects.toThrow()
    s.close()
  })
  it('maps HDR footage to SDR', async () => {
    const hdr = join(dir, 'hdr.mp4')
    await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=gray:s=128x128:r=30:d=0.2', '-vf', 'format=yuv420p10le,setparams=color_primaries=bt2020:color_trc=arib-std-b67:colorspace=bt2020nc:range=tv', '-c:v', 'libx265', '-x265-params', 'log-level=error:colorprim=bt2020:transfer=arib-std-b67:colormatrix=bt2020nc', hdr])
    const colour = await colourFilters(bins().ffprobe, hdr)
    expect(colour).toContain('tonemap')
    const s = new FrameSource(bins().ffmpeg, { file: hdr, fps: 30, width: 128, height: 128, colour })
    const px = new Uint8Array(await s.frame(1)).subarray(0, 4)
    expect(px[0]).toBeGreaterThan(60)
    expect(px[0]).toBeLessThan(220)
    expect(Math.abs(px[0] - px[2])).toBeLessThan(6)
    s.close()
  })
})

const W = 320
const H = 180
async function encode(p: Partial<ExportSettings>, sound = true, frames = 30, encoder = 'software', more: Partial<ExportRequest> = {}) {
  const settings = { ...DEFAULT_EXPORT, ...p }
  const info = formatInfo(settings.format)
  let mix: { path: string; dispose: () => Promise<void> } | null = null
  if (info.audio && sound) {
    const path = join(dir, `mix-${Math.random()}.pcm`)
    const n = (48000 * frames) / settings.fps
    await writeFile(path, Buffer.from(Float32Array.from({ length: n * 2 }, (_, i) => Math.sin(i / 20) * 0.3).buffer))
    mix = { path, dispose: async () => undefined }
  }
  const request: ExportRequest = { name: `${settings.format}-${settings.codec}`, folder: dir, settings, out: { width: W, height: H }, picture: { width: W, height: H }, frames: info.video ? frames : 0, seconds: frames / settings.fps, mixId: null, ...more }
  const s = await ExportSession.start(bins().ffmpeg, request, encoder, dir, mix)
  const px = exportPixels(settings)
  for (let i = 0; i < request.frames; i++) {
    const f = new Uint8Array(frameBytes(request.picture, px))
    f.fill(px === 'rgba' ? 200 : 128)
    f.fill(i * 4, 0, request.picture.width * 20)
    await s.frame(f.buffer)
  }
  return s
}

describe('encoding', () => {
  for (const [format, codec, video, audio] of [
    ['mp4', 'h264', 'h264', 'aac'],
    ['mp4', 'h265', 'hevc', 'aac'],
    ['mov', 'prores', 'prores', 'pcm_s16le'],
    ['mkv', 'h264', 'h264', 'aac'],
    ['webm', 'vp9', 'vp9', 'opus'],
    ['gif', 'h264', 'gif', ''],
    ['mp3', 'h264', '', 'mp3'],
    ['wav', 'h264', '', 'pcm_s16le']
  ] as const)
    it(`writes ${format} (${codec})`, async () => {
      const r = await (await encode({ format, codec, fps: format === 'gif' ? 15 : 30 })).finish()
      expect(r.bytes).toBeGreaterThan(500)
      const p = await probeStreams(r.path)
      expect(p.codecs).toEqual([video, audio].filter(Boolean))
      if (video) expect([p.width, p.height]).toEqual([W, H])
      expect(p.duration).toBeGreaterThan(format === 'gif' ? 1.9 : 0.98)
      expect(p.duration).toBeLessThan(format === 'gif' ? 2.1 : 1.08)
    })
  it('writes a PNG sequence into its own folder, even with a % in the name', async () => {
    const r = await (await encode({ format: 'png' }, false, 5, 'software', { name: '100% done' })).finish()
    expect((await readdir(r.path)).sort()).toEqual([1, 2, 3, 4, 5].map((i) => `frame_0000${i}.png`))
  })
  it('never overwrites a file', async () => {
    const a = await (await encode({}, false, 3, 'software', { name: 'same' })).finish()
    const b = await (await encode({}, false, 3, 'software', { name: 'same' })).finish()
    expect(a.path).not.toBe(b.path)
    expect(b.path).toContain('same (2).mp4')
  })
  it('leaves nothing behind when canceled', async () => {
    const before = (await readdir(dir)).filter((f) => !f.startsWith('mix-'))
    for (const format of ['mp4', 'png', 'gif'] as const) await (await encode({ format }, false, 10, 'software', { name: 'gone' })).cancel()
    expect((await readdir(dir)).filter((f) => !f.startsWith('mix-'))).toEqual(before)
  })
  it('keeps a constant bitrate', async () => {
    const r = await (await encode({ rate: { mode: 'cbr', mbps: 4 } }, false, 150)).finish()
    const mbps = ((await stat(r.path)).size * 8) / 5 / 1e6
    expect(mbps).toBeGreaterThan(3.2)
    expect(mbps).toBeLessThan(4.6)
  })
  it('refuses folders it cannot write to', async () => {
    const file = join(dir, 'a-file')
    await writeFile(file, '')
    const request: ExportRequest = { name: 'x', folder: file, settings: DEFAULT_EXPORT, out: { width: W, height: H }, picture: { width: W, height: H }, frames: 1, seconds: 1, mixId: null }
    await expect(ExportSession.start(bins().ffmpeg, request, 'software', join(file, 'sub'), null)).rejects.toThrow()
  })
  it('encodes on the graphics card when it can', async () => {
    const list = await hardwareEncoders(bins().ffmpeg)
    for (const e of list) {
      const r = await (await encode({ codec: e.codec }, true, 30, e.id, { name: e.id })).finish()
      expect((await probeStreams(r.path)).codecs[0]).toBe(e.codec === 'h264' ? 'h264' : 'hevc')
    }
    expect(await encoderWorks(bins().ffmpeg, process.platform === 'darwin' ? 'h264_nvenc' : 'h264_videotoolbox', 'h264')).toBe(false)
    await writeFile(join(dir, 'hw.json'), JSON.stringify(list))
    process.stdout.write(`hardware: ${list.map((e) => e.id).join(', ') || 'none'}\n`)
  })
})
