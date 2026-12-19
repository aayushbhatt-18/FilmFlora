import { app, shell } from 'electron'
import { appendFile, mkdir, rename, stat } from 'node:fs/promises'
import { join } from 'node:path'

/** Errors are written to a file on this computer and are never sent anywhere. */

const dir = () => join(app.getPath('userData'), 'Logs')
const MAX_BYTES = 2 * 1024 * 1024
let tail: Promise<unknown> = Promise.resolve()

export function logError(where: string, err: unknown): void {
  const text = err instanceof Error ? (err.stack ?? err.message) : String(err)
  const line = `${new Date().toISOString()} FilmFlora ${app.getVersion()} ${process.platform} [${where}] ${text.slice(0, 8000)}\n`
  tail = tail
    .then(async () => {
      const file = join(dir(), 'errors.log')
      await mkdir(dir(), { recursive: true })
      if (((await stat(file).catch(() => null))?.size ?? 0) > MAX_BYTES) await rename(file, join(dir(), 'errors.old.log'))
      await appendFile(file, line)
    })
    .catch(() => undefined)
}

export async function showLogs(): Promise<void> {
  await mkdir(dir(), { recursive: true })
  await shell.openPath(dir())
}
