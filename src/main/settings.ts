import { app } from 'electron'
import { accessSync, constants, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Settings the main process needs before a window exists. Everything else lives in the renderer. */
export interface MainSettings {
  cacheDir?: string
  window?: { x?: number; y?: number; width: number; height: number; maximized: boolean }
}

const file = () => join(app.getPath('userData'), 'settings.json')
let cached: MainSettings | null = null

export function settings(): MainSettings {
  if (!cached) {
    try {
      const v = JSON.parse(readFileSync(file(), 'utf8')) as unknown
      cached = typeof v === 'object' && v !== null ? (v as MainSettings) : {}
    } catch {
      cached = {}
    }
  }
  return cached
}

export function changeSettings(p: Partial<MainSettings>): void {
  cached = { ...settings(), ...p }
  try {
    writeFileSync(`${file()}.tmp`, JSON.stringify(cached))
    renameSync(`${file()}.tmp`, file())
  } catch {
    // Settings are a convenience: a full or read-only disk must not stop the app.
  }
}

export const defaultCacheDir = (): string => join(app.getPath('userData'), 'MediaCache')

/** Can files be made in this folder? */
export function usableFolder(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true })
    accessSync(dir, constants.W_OK)
    return true
  } catch {
    return false
  }
}

/** The chosen cache folder, or the standard one while that can't be used (say, an unplugged drive). */
export function cacheDir(): string {
  const chosen = settings().cacheDir
  return typeof chosen === 'string' && chosen && usableFolder(chosen) ? chosen : defaultCacheDir()
}
