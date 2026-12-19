import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { ImportedMedia, MediaJobUpdate } from '@shared/media'
import { binariesExist } from '../../src/main/media/binaries'
import { importPaths, walkFolder } from '../../src/main/media/importer'
import { cacheKeyFor, MediaPipeline } from '../../src/main/media/pipeline'
import { liveProcessCount } from '../../src/main/media/process'
import { bins, makeAudio, makeGif, makeImage, makeLongDir, makeSvg, makeTempDir, makeVideo, probeStreams, removeDir } from '../helpers/fixtures'

let dir: string
const files: Record<string, string> = {}

beforeAll(async () => {
  dir = await makeTempDir()
  const p = (name: string) => join(dir, name)
  // Containers and codecs from the spec's import list.
  files.mp4 = await makeVideo(p('basic clip.mp4'))
  files.mov = await makeVideo(p('take.mov'))
  files.mkv = await makeVideo(p('take.mkv'))
  files.webm = await makeVideo(p('take.webm'), { vcodec: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '300k'], acodec: ['-c:a', 'libopus'] })
  files.avi = await makeVideo(p('take.avi'), { vcodec: ['-c:v', 'mpeg4'], acodec: ['-c:a', 'mp3'] })
  files.silent = await makeVideo(p('no audio.mp4'), { audio: false })
  files.mp3 = await makeAudio(p('tone.mp3'))
  files.wav = await makeAudio(p('tone.wav'))
  files.aac = await makeAudio(p('tone.aac'), 2, ['-c:a', 'aac'])
  files.flac = await makeAudio(p('tone.flac'))
  files.png = await makeImage(p('still.png'))
  files.jpg = await makeImage(p('photo.jpg'), 400, 300)
  files.gif = await makeGif(p('anim.gif'))
  files.svg = await makeSvg(p('logo.svg'))
  // Unicode / Hindi / spaces / shell metacharacters in the name.
  files.hindi = await makeVideo(p('वीडियो क्लिप – टेस्ट (1).mp4'), { seconds: 2 })
  files.weird = await makeVideo(p("it's $HOME & `x` ; rm -rf.mp4"), { seconds: 1, audio: false })
  // Longer than Windows' legacy MAX_PATH.
  files.long = await makeVideo(join(await makeLongDir(dir), 'deep clip.mp4'), { seconds: 1 })
  // 4K source to exercise proxies.
  files.uhd = await makeVideo(p('drone 4k.mp4'), { width: 3840, height: 2160, seconds: 2, fps: 25 })
  // Failure cases.
  files.corrupt = p('broken.mp4')
  await writeFile(files.corrupt, Buffer.from('this is definitely not an mp4 file'.repeat(50)))
  files.empty = p('empty.mov')
  await writeFile(files.empty, '')
  files.text = p('notes.txt')
  await writeFile(files.text, 'hello')
  files.missing = p('gone.mp4')
})

afterAll(async () => {
  await removeDir(dir)
})

describe('bundled binaries', () => {
  it('exist and run', async () => {
    expect(binariesExist()).toEqual({ ffmpeg: true, ffprobe: true })
    const probe = await probeStreams(files.mp4)
    expect(probe.width).toBe(640)
  })
})

describe('importPaths', () => {
  let imported: ImportedMedia[]
  let failed: Awaited<ReturnType<typeof importPaths>>['failed']

  beforeAll(async () => {
    ;({ imported, failed } = await importPaths(bins().ffprobe, Object.values(files)))
  })

  const byPath = (path: string) => imported.find((m) => m.path === path)

  it('imports every supported container and codec', () => {
    for (const key of ['mp4', 'mov', 'mkv', 'webm', 'avi', 'silent', 'hindi', 'weird', 'long', 'uhd']) {
      const m = byPath(files[key])
      expect(m, key).toBeDefined()
      expect(m!.probe.type, key).toBe('video')
      expect(m!.probe.duration, key).toBeGreaterThan(0.5)
    }
    for (const key of ['mp3', 'wav', 'aac', 'flac']) {
      const m = byPath(files[key])
      expect(m?.probe.type, key).toBe('audio')
      expect(m!.probe.duration, key).toBeCloseTo(2, 0)
    }
    for (const key of ['png', 'jpg', 'svg']) expect(byPath(files[key])?.probe.type, key).toBe('image')
  })

  it('reads accurate metadata', () => {
    const mp4 = byPath(files.mp4)!.probe
    expect(mp4).toMatchObject({ width: 640, height: 360, fps: 30, hasAudio: true, videoCodec: 'h264', audioCodec: 'aac' })
    expect(mp4.duration).toBeCloseTo(3, 1)
    expect(byPath(files.silent)!.probe.hasAudio).toBe(false)
    expect(byPath(files.uhd)!.probe).toMatchObject({ width: 3840, height: 2160, fps: 25 })
    expect(byPath(files.jpg)!.probe).toMatchObject({ width: 400, height: 300, duration: 0 })
    expect(byPath(files.svg)!.probe).toMatchObject({ width: 200, height: 100 })
    expect(byPath(files.gif)!.probe).toMatchObject({ type: 'video', animated: true, hasAudio: false })
  })

  it('preserves Unicode names exactly', () => {
    expect(byPath(files.hindi)!.name).toBe('वीडियो क्लिप – टेस्ट (1).mp4')
    expect(byPath(files.weird)!.name).toBe("it's $HOME & `x` ; rm -rf.mp4")
  })

  it('reports each bad file with a readable reason, without failing the batch', () => {
    const code = (path: string) => failed.find((f) => f.path === path)?.code
    expect(code(files.corrupt)).toBe('unreadable')
    expect(code(files.empty)).toBe('empty')
    expect(code(files.text)).toBe('unsupported')
    expect(code(files.missing)).toBe('not-found')
    expect(failed).toHaveLength(4)
    for (const f of failed) expect(f.reason.length).toBeGreaterThan(10)
    // FFmpeg's own error is kept, without repeating the full path.
    const corrupt = failed.find((f) => f.path === files.corrupt)!
    expect(corrupt.reason).toMatch(/Invalid data/)
    expect(corrupt.reason).not.toContain(dir)
  })

  it('deduplicates repeated paths', async () => {
    const r = await importPaths(bins().ffprobe, [files.mp4, files.mp4])
    expect(r.imported).toHaveLength(1)
  })
})

describe('walkFolder', () => {
  it('finds supported media recursively and counts skipped files', async () => {
    const { paths, skipped } = await walkFolder(dir)
    expect(paths).toContain(files.long)
    expect(paths).toContain(files.hindi)
    expect(paths).not.toContain(files.text)
    expect(skipped).toBe(1)
  })
})

describe('MediaPipeline', () => {
  let cacheRoot: string
  let pipeline: MediaPipeline
  const updates: MediaJobUpdate[] = []

  beforeAll(async () => {
    cacheRoot = await makeTempDir('filmflora-cache-')
    pipeline = new MediaPipeline({ binaries: bins(), cacheRoot, emit: (u) => updates.push(u) })
  })
  afterAll(async () => {
    pipeline.dispose()
    await removeDir(cacheRoot)
  })

  const settle = async (mediaId: string, kind: MediaJobUpdate['kind'], timeoutMs = 60_000) => {
    const end = Date.now() + timeoutMs
    for (;;) {
      const last = updates.filter((u) => u.mediaId === mediaId && u.kind === kind).at(-1)
      if (last && ['done', 'failed', 'canceled'].includes(last.status)) return last
      if (Date.now() > end) throw new Error(`Timed out waiting for ${kind}`)
      await new Promise((r) => setTimeout(r, 50))
    }
  }
  const fileOf = (url: string) => join(cacheRoot, url.replace('ffmedia://cache/', ''))

  async function importOne(path: string): Promise<ImportedMedia> {
    const { imported } = await importPaths(bins().ffprobe, [path])
    pipeline.register(imported[0])
    return imported[0]
  }

  it('creates a thumbnail, filmstrip and waveform for video with audio', async () => {
    const m = await importOne(files.hindi)
    pipeline.start(m.id, 'above-1080p')
    const thumb = await settle(m.id, 'thumbnail')
    const strip = await settle(m.id, 'filmstrip')
    const wave = await settle(m.id, 'waveform')
    expect([thumb.status, strip.status, wave.status]).toEqual(['done', 'done', 'done'])

    const t = await probeStreams(fileOf(thumb.url!))
    expect(t.width).toBe(320)
    expect(t.height).toBe(180)

    const s = await probeStreams(fileOf(strip.filmstrip!.url))
    expect(s.width).toBe(strip.filmstrip!.frames * strip.filmstrip!.tileWidth)
    expect(s.height).toBe(strip.filmstrip!.tileHeight)

    const peaks = await readFile(fileOf(wave.waveform!.url))
    expect(peaks.length).toBeGreaterThanOrEqual(195) // 2 s × 100 peaks/s
    expect(peaks.length).toBeLessThanOrEqual(205)
    expect(Math.max(...peaks)).toBeGreaterThan(30) // the sine is audible
    // Conformed playback audio: 48 kHz s16le, 2 s long, and the 440 Hz sine is in it.
    const au = wave.audio!
    expect(au).toMatchObject({ sampleRate: 48000 })
    expect(Math.abs(au.frames / 48000 - 2)).toBeLessThan(0.05)
    const pcm = await readFile(fileOf(au.url))
    expect(pcm.length).toBe(au.frames * au.channels * 2)
    // Count zero crossings in 1 s of the first channel: a 440 Hz sine crosses 880 times.
    let crossings = 0
    for (let i = 1; i < 48000; i++) {
      const a = pcm.readInt16LE((i - 1) * au.channels * 2)
      const b = pcm.readInt16LE(i * au.channels * 2)
      if ((a < 0 && b >= 0) || (a >= 0 && b < 0)) crossings++
    }
    expect(Math.abs(crossings - 880)).toBeLessThan(10)
    // No proxy for a small clip under the default policy.
    expect(updates.some((u) => u.mediaId === m.id && u.kind === 'proxy')).toBe(false)
  })

  it('works for paths longer than MAX_PATH', async () => {
    const m = await importOne(files.long)
    pipeline.start(m.id, 'off')
    expect((await settle(m.id, 'thumbnail')).status).toBe('done')
    expect((await settle(m.id, 'waveform')).status).toBe('done')
  })

  it('makes audio-only files produce just a waveform, and images just a thumbnail', async () => {
    const a = await importOne(files.flac)
    const i = await importOne(files.png)
    pipeline.start(a.id, 'above-720p')
    pipeline.start(i.id, 'above-720p')
    const aw = await settle(a.id, 'waveform')
    expect(aw.status).toBe('done')
    // A mono 44.1 kHz FLAC is conformed to mono 48 kHz.
    expect(aw.audio).toMatchObject({ sampleRate: 48000, channels: 1 })
    expect(Math.abs(aw.audio!.frames / 48000 - 2)).toBeLessThan(0.05)
    const it = await settle(i.id, 'thumbnail')
    expect(it.url).toMatch(/thumb\.png$/)
    expect(updates.filter((u) => u.mediaId === a.id).map((u) => u.kind).every((k) => k === 'waveform')).toBe(true)
  })

  it('generates a 1280×720 H.264 proxy for 4K media with progress', async () => {
    const m = await importOne(files.uhd)
    pipeline.start(m.id, 'above-1080p')
    const done = await settle(m.id, 'proxy', 120_000)
    expect(done.status).toBe('done')
    const out = await probeStreams(fileOf(done.url!))
    expect(out).toMatchObject({ width: 1280, height: 720 })
    expect(out.codecs).toEqual(expect.arrayContaining(['h264', 'aac']))
    expect(out.duration).toBeCloseTo(2, 0)
    const progress = updates.filter((u) => u.mediaId === m.id && u.kind === 'proxy' && u.status === 'running').map((u) => u.progress ?? 0)
    expect(Math.max(...progress)).toBeGreaterThan(0.5)
  })

  it('reuses cached results for an unchanged file', async () => {
    const m = await importOne(files.uhd) // same path/size/mtime → same cache key
    const before = Date.now()
    pipeline.createProxy(m.id)
    const done = await settle(m.id, 'proxy')
    expect(done.status).toBe('done')
    expect(Date.now() - before).toBeLessThan(2000)
  })

  it('cancels a proxy mid-encode without leaving partial files or processes', async () => {
    const big = await makeVideo(join(dir, 'long 4k.mp4'), { width: 3840, height: 2160, seconds: 12, fps: 30, audio: false })
    const m = await importOne(big)
    pipeline.createProxy(m.id)
    // Wait until FFmpeg is actually encoding.
    for (let i = 0; i < 400 && !updates.some((u) => u.mediaId === m.id && u.kind === 'proxy' && u.status === 'running'); i++) {
      await new Promise((r) => setTimeout(r, 25))
    }
    await new Promise((r) => setTimeout(r, 300))
    await pipeline.deleteProxy(m.id)
    expect((await settle(m.id, 'proxy')).status).toBe('canceled')
    await new Promise((r) => setTimeout(r, 300))
    // It was stopped mid-encode, not after finishing.
    const proxyUpdates = updates.filter((u) => u.mediaId === m.id && u.kind === 'proxy')
    expect(proxyUpdates.some((u) => u.status === 'done')).toBe(false)
    expect(Math.max(...proxyUpdates.map((u) => u.progress ?? 0))).toBeLessThan(1)
    // No partial or final proxy left behind.
    for (const d of await readdir(cacheRoot)) {
      const names = await readdir(join(cacheRoot, d))
      expect(names.filter((n) => n.endsWith('.part'))).toEqual([])
      if (d === cacheKeyFor(m)) expect(names).not.toContain('proxy.mp4')
    }
    expect(liveProcessCount()).toBe(0)
  })

  it('reports a failed job with a friendly message when the source vanishes', async () => {
    const tmp = await makeVideo(join(dir, 'will vanish.mp4'), { seconds: 1 })
    const m = await importOne(tmp)
    const { rm } = await import('node:fs/promises')
    await rm(tmp)
    pipeline.start(m.id, 'off')
    const r = await settle(m.id, 'thumbnail')
    expect(r.status).toBe('failed')
    expect(r.error).toMatch(/thumbnail/)
    expect((await stat(cacheRoot)).isDirectory()).toBe(true)
  })

  it('only resolves cache files inside the cache root', () => {
    expect(pipeline.resolveCacheFile('../../etc/passwd')).toBeUndefined()
    expect(pipeline.resolveCacheFile('abc/thumb.jpg')).toBe(join(cacheRoot, 'abc', 'thumb.jpg'))
  })
})
