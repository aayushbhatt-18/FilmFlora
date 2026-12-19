import type { EncoderInfo } from '@shared/export'
import { run } from '../media/process'
import { videoArgs } from './encoder'

/** Finds out which graphics card encoders really work here, by encoding a few frames with each. */

const FAMILIES: { id: string; label: string; platforms: NodeJS.Platform[] }[] = [
  { id: 'nvenc', label: 'NVIDIA NVENC', platforms: ['win32', 'linux'] },
  { id: 'qsv', label: 'Intel Quick Sync', platforms: ['win32', 'linux'] },
  { id: 'amf', label: 'AMD AMF', platforms: ['win32'] },
  { id: 'videotoolbox', label: 'Apple VideoToolbox', platforms: ['darwin'] }
]

/** True when the encoder accepts a picture of this size on this computer. */
export async function encoderWorks(ffmpeg: string, encoder: string, codec: 'h264' | 'h265', width = 640, height = 360, fps = 30): Promise<boolean> {
  try {
    await run(ffmpeg, ['-v', 'error', '-nostdin', '-f', 'lavfi', '-i', `color=black:s=${width}x${height}:r=${fps}`, '-frames:v', '4', '-pix_fmt', 'yuv420p', ...videoArgs(encoder, codec, { mode: 'vbr', mbps: 8 }), '-f', 'null', '-'], { signal: AbortSignal.timeout(15_000) })
    return true
  } catch {
    return false
  }
}

let found: Promise<EncoderInfo[]> | null = null

/** Working hardware encoders, best first. Tested once per session. */
export function hardwareEncoders(ffmpeg: string): Promise<EncoderInfo[]> {
  found ??= (async () => {
    const out: EncoderInfo[] = []
    for (const f of FAMILIES) {
      if (!f.platforms.includes(process.platform)) continue
      for (const codec of ['h264', 'h265'] as const) {
        const id = `${codec === 'h264' ? 'h264' : 'hevc'}_${f.id}`
        if (!out.some((e) => e.codec === codec) && (await encoderWorks(ffmpeg, id, codec))) out.push({ codec, id, label: f.label })
      }
    }
    return out
  })()
  return found
}
