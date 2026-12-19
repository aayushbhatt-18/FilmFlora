import { describe, expect, it } from 'vitest'
import { extensionOf, isSupportedPath, needsProxy, type ProbeResult } from '@shared/media'
import { interpretProbe, parseRate } from '../../src/main/media/probe'
import { filmstripFrameCount, proxySize } from '../../src/main/media/generate'
import { parseRange } from '../../src/main/media/range'
import { cacheKeyFor } from '../../src/main/media/pipeline'
import { describeError } from '../../src/main/media/importer'

const video = (over: Partial<ProbeResult> = {}): ProbeResult => ({
  type: 'video', duration: 10, width: 1920, height: 1080, hasVideo: true, hasAudio: true, container: 'mov', ...over
})

describe('extensions', () => {
  it('reads lower-cased extensions from Windows and POSIX paths', () => {
    expect(extensionOf('C:\\Clips\\My Video.MP4')).toBe('mp4')
    expect(extensionOf('/home/u/वीडियो क्लिप.mov')).toBe('mov')
    expect(extensionOf('/tmp/.hidden')).toBe('')
    expect(extensionOf('/tmp/noext')).toBe('')
  })
  it('accepts every format the spec lists', () => {
    for (const ext of ['mp4', 'mov', 'mkv', 'avi', 'webm', 'mp3', 'wav', 'aac', 'flac', 'png', 'jpg', 'gif', 'svg']) {
      expect(isSupportedPath(`a.${ext}`)).toBe(true)
    }
    expect(isSupportedPath('notes.txt')).toBe(false)
  })
})

describe('needsProxy', () => {
  it('follows the policy thresholds', () => {
    const uhd = video({ width: 3840, height: 2160 })
    expect(needsProxy(uhd, 'off')).toBe(false)
    expect(needsProxy(uhd, 'above-1080p')).toBe(true)
    expect(needsProxy(uhd, 'above-4k')).toBe(false)
    expect(needsProxy(video(), 'above-1080p')).toBe(false)
    expect(needsProxy(video(), 'above-720p')).toBe(true)
  })
  it('proxies high-bitrate media regardless of size', () => {
    expect(needsProxy(video({ bitrate: 150_000_000 }), 'above-1080p')).toBe(true)
  })
  it('never proxies audio, stills or animated GIFs', () => {
    expect(needsProxy(video({ type: 'audio', hasVideo: false }), 'above-720p')).toBe(false)
    expect(needsProxy(video({ type: 'image', width: 8000, height: 6000 }), 'above-720p')).toBe(false)
    expect(needsProxy(video({ animated: true, width: 4000, height: 4000 }), 'above-720p')).toBe(false)
  })
})

describe('interpretProbe', () => {
  it('parses frame rates', () => {
    expect(parseRate('30000/1001')).toBeCloseTo(29.97, 2)
    expect(parseRate('25/1')).toBe(25)
    expect(parseRate('0/0')).toBeUndefined()
  })
  it('swaps dimensions for rotated phone video', () => {
    const r = interpretProbe(
      {
        streams: [{ codec_type: 'video', codec_name: 'h264', width: 1920, height: 1080, avg_frame_rate: '30/1', side_data_list: [{ rotation: -90 }] }],
        format: { format_name: 'mov,mp4,m4a,3gp,3g2,mj2', duration: '5.0' }
      },
      'clip.mov'
    )
    expect(r).toMatchObject({ type: 'video', width: 1080, height: 1920, rotation: 270, fps: 30, container: 'mov', hasAudio: false })
  })
  it('treats MP3 cover art as audio, not video', () => {
    const r = interpretProbe(
      {
        streams: [
          { codec_type: 'audio', codec_name: 'mp3', sample_rate: '44100', channels: 2 },
          { codec_type: 'video', codec_name: 'mjpeg', width: 500, height: 500, disposition: { attached_pic: 1 } }
        ],
        format: { format_name: 'mp3', duration: '183.2' }
      },
      'song.mp3'
    )
    expect(r).toMatchObject({ type: 'audio', hasVideo: false, duration: 183.2, sampleRate: 44100, channels: 2 })
  })
  it('detects stills and animated GIFs', () => {
    const png = interpretProbe({ streams: [{ codec_type: 'video', codec_name: 'png', width: 64, height: 32 }], format: { format_name: 'png_pipe' } }, 'a.png')
    expect(png).toMatchObject({ type: 'image', duration: 0 })
    const gif = interpretProbe({ streams: [{ codec_type: 'video', codec_name: 'gif', width: 64, height: 32, nb_read_frames: '10' }], format: { format_name: 'gif', duration: '1.0' } }, 'a.gif')
    expect(gif).toMatchObject({ type: 'video', animated: true, duration: 1 })
    const stillGif = interpretProbe({ streams: [{ codec_type: 'video', codec_name: 'gif', width: 64, height: 32, nb_read_frames: '1' }], format: { format_name: 'gif', duration: '0.1' } }, 'b.gif')
    expect(stillGif.type).toBe('image')
  })
  it('rejects files without streams', () => {
    expect(() => interpretProbe({ streams: [], format: {} }, 'x.mp4')).toThrow()
  })
})

describe('derived media sizes', () => {
  it('keeps proxy dimensions even and within 1280px', () => {
    expect(proxySize(3840, 2160)).toEqual({ width: 1280, height: 720 })
    expect(proxySize(1080, 1920)).toEqual({ width: 720, height: 1280 })
    expect(proxySize(1001, 501)).toEqual({ width: 1002, height: 502 })
  })
  it('samples 6 to 20 filmstrip frames', () => {
    expect(filmstripFrameCount(1)).toBe(6)
    expect(filmstripFrameCount(30)).toBe(15)
    expect(filmstripFrameCount(7200)).toBe(20)
  })
})

describe('parseRange', () => {
  it('handles open, closed and suffix ranges', () => {
    expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 })
    expect(parseRange('bytes=500-', 1000)).toEqual({ start: 500, end: 999 })
    expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 })
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ start: 900, end: 999 })
  })
  it('rejects malformed or unsatisfiable ranges', () => {
    expect(parseRange(null, 1000)).toBeNull()
    expect(parseRange('bytes=2000-', 1000)).toBeNull()
    expect(parseRange('bytes=5-1', 1000)).toBeNull()
    expect(parseRange('items=0-1', 1000)).toBeNull()
  })
})

describe('cache keys and errors', () => {
  it('changes the cache key when the file changes', () => {
    const a = cacheKeyFor({ path: '/a.mp4', size: 10, mtimeMs: 1 })
    expect(a).toMatch(/^[a-f0-9]{24}$/)
    expect(cacheKeyFor({ path: '/a.mp4', size: 11, mtimeMs: 1 })).not.toBe(a)
    expect(cacheKeyFor({ path: '/a.mp4', size: 10, mtimeMs: 1 })).toBe(a)
  })
  it('turns errno codes into readable reasons', () => {
    expect(describeError('/x.mp4', Object.assign(new Error(), { code: 'ENOENT' })).code).toBe('not-found')
    expect(describeError('/x.mp4', Object.assign(new Error(), { code: 'EACCES' })).reason).toMatch(/permission/)
  })
})
