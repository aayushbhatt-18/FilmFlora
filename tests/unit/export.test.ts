import { describe, expect, it } from 'vitest'
import { DEFAULT_EXPORT, estimateBytes, EXPORT_FORMATS, EXPORT_PRESETS, exportSize, formatInfo, suggestedMbps, type ExportRequest, type ExportSettings } from '@shared/export'
import { encodeArgs, videoArgs } from '../../src/main/export/encoder'
import { explain } from '../../src/main/export/session'

const HD = { width: 1920, height: 1080 }
const req = (p: Partial<ExportSettings>): ExportRequest => ({ name: 'x', folder: '/x', settings: { ...DEFAULT_EXPORT, ...p }, out: HD, picture: HD, frames: 30, seconds: 1, mixId: null })

describe('export sizes', () => {
  it('names resolutions by the short side and keeps the shape', () => {
    expect(exportSize(HD, 2160).out).toEqual({ width: 3840, height: 2160 })
    expect(exportSize({ width: 1080, height: 1920 }, 720).out).toEqual({ width: 720, height: 1280 })
    expect(exportSize(HD, 'project').out).toEqual(HD)
  })
  it('fits the picture into a custom size of another shape, always with even sides', () => {
    expect(exportSize(HD, { width: 1080, height: 1080 })).toEqual({ out: { width: 1080, height: 1080 }, picture: { width: 1080, height: 608 } })
    for (const w of [333, 1001, 479]) for (const h of [777, 201]) {
      const { out, picture } = exportSize({ width: 2520, height: 1080 }, { width: w, height: h })
      for (const n of [out.width, out.height, picture.width, picture.height]) expect(n % 2).toBe(0)
      expect(picture.width).toBeLessThanOrEqual(out.width)
      expect(picture.height).toBeLessThanOrEqual(out.height)
    }
  })
  it('suggests rising bitrates', () => {
    expect(suggestedMbps(HD, 30, 'h264', 'High')).toBeCloseTo(8.1, 1)
    expect(suggestedMbps(HD, 60, 'h264', 'High')).toBeGreaterThan(suggestedMbps(HD, 30, 'h264', 'High'))
    expect(suggestedMbps(HD, 30, 'h265', 'High')).toBeLessThan(suggestedMbps(HD, 30, 'h264', 'High'))
    expect(estimateBytes({ ...DEFAULT_EXPORT, rate: { mode: 'cbr', mbps: 8 }, audioKbps: 192 }, HD, 10)).toBe(10_240_000)
  })
  it('has only presets that can be encoded', () => {
    for (const p of EXPORT_PRESETS) {
      const s = { ...DEFAULT_EXPORT, ...p.settings }
      expect(formatInfo(s.format).codecs).toContain(s.codec)
    }
  })
})

describe('encoder command lines', () => {
  it('tags colours, keeps the constant bitrate constant and pads custom shapes', () => {
    const a = encodeArgs(req({ rate: { mode: 'cbr', mbps: 5 } }), 'software', '/mix.pcm', '/out.mp4').join(' ')
    expect(a).toContain('-b:v 5000k -minrate 5000k -maxrate 5000k')
    expect(a).toContain('-colorspace bt709')
    expect(a).toContain('+faststart')
    const r = { ...req({}), out: { width: 1080, height: 1080 }, picture: { width: 1080, height: 608 } }
    expect(encodeArgs(r, 'software', null, '/o.mp4').join(' ')).toContain('pad=1080:1080')
    expect(encodeArgs(r, 'software', null, '/o.mp4')).toContain('-an')
  })
  it('uses each hardware family the way it expects', () => {
    const q = { mode: 'quality', level: 'High' } as const
    expect(videoArgs('h264_nvenc', 'h264', q)).toContain('-cq')
    expect(videoArgs('hevc_qsv', 'h265', q)).toContain('-global_quality')
    expect(videoArgs('h264_amf', 'h264', q)).toContain('cqp')
    expect(videoArgs('h264_videotoolbox', 'h264', q)).toContain('-q:v')
    expect(encodeArgs(req({ codec: 'h265' }), 'hevc_nvenc', null, '/o.mp4').join(' ')).toContain('-tag:v hvc1')
  })
  it('never pipes frames into sound-only formats', () => {
    for (const f of EXPORT_FORMATS) expect(encodeArgs(req({ format: f.id }), 'software', '/m.pcm', '/o').includes('pipe:0')).toBe(f.video)
  })
  it('explains common failures', () => {
    expect(explain('av_interleaved_write_frame(): No space left on device')).toBe('The disk is full')
    expect(explain('/x/y.mp4: Permission denied')).toContain('cannot be written')
  })
})
