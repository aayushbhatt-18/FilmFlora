import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/**
 * Locates the bundled FFmpeg / FFprobe binaries. FFprobe is put beside FFmpeg by scripts/ffprobe.mjs.
 *
 * In a packaged app the npm packages live inside app.asar, but executables
 * cannot be spawned from an archive; electron-builder's `asarUnpack` copies
 * them to app.asar.unpacked, so the path is rewritten accordingly.
 */

// The bundled main process is CommonJS and has `require`; under the test runner
// (ESM) fall back to resolving from the project root.
const req: NodeJS.Require = typeof require === 'function' ? require : createRequire(`${process.cwd()}/index.js`)

function unpacked(p: string): string {
  return p.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
}

export interface Binaries {
  ffmpeg: string
  ffprobe: string
}

let cached: Binaries | null = null

export function resolveBinaries(): Binaries {
  if (cached) return cached
  const override = { ffmpeg: process.env.FILMFLORA_FFMPEG, ffprobe: process.env.FILMFLORA_FFPROBE }
  const ffmpeg = override.ffmpeg || unpacked(String(req('ffmpeg-static')))
  const ffprobe = override.ffprobe || unpacked(join(dirname(String(req('ffmpeg-static'))), process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe'))
  cached = { ffmpeg, ffprobe }
  return cached
}

export function binariesExist(b: Binaries = resolveBinaries()): { ffmpeg: boolean; ffprobe: boolean } {
  return { ffmpeg: existsSync(b.ffmpeg), ffprobe: existsSync(b.ffprobe) }
}
