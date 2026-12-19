import { randomUUID } from 'node:crypto'
import { mkdir, open, rm, type FileHandle } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/**
 * Receives mixed-down audio from the renderer in pieces and keeps it in a
 * temporary file (32-bit float, interleaved stereo, 48 kHz). Used by compound
 * clips and by the export.
 */

interface Mix {
  file: FileHandle
  path: string
  queue: Promise<unknown>
}
const mixes = new Map<string, Mix>()
const MAX_CHUNK = 128 * 1024 * 1024
export const MIX_FORMAT = ['-f', 'f32le', '-ar', '48000', '-ac', '2'] as const

export async function beginMix(): Promise<string> {
  const id = randomUUID()
  const dir = join(tmpdir(), 'filmflora-mix')
  await mkdir(dir, { recursive: true })
  const path = join(dir, `${id}.pcm`)
  mixes.set(id, { file: await open(path, 'w'), path, queue: Promise.resolve() })
  return id
}

export async function mixChunk(id: unknown, data: unknown): Promise<void> {
  const m = mixes.get(id as string)
  if (!m || !(data instanceof ArrayBuffer) || data.byteLength > MAX_CHUNK) throw new Error('Invalid audio data')
  const write = m.queue.then(() => m.file.write(Buffer.from(data)))
  m.queue = write.catch(() => undefined)
  await write
}

/** Closes the file and hands it over; the caller deletes it with `dispose`. */
export async function takeMix(id: unknown): Promise<{ path: string; dispose: () => Promise<void> }> {
  const m = mixes.get(id as string)
  if (!m) throw new Error('Unknown audio mix')
  mixes.delete(id as string)
  await m.queue
  await m.file.close()
  return { path: m.path, dispose: () => rm(m.path, { force: true }) }
}

export async function dropMix(id: unknown): Promise<void> {
  if (!mixes.has(id as string)) return
  await (await takeMix(id)).dispose()
}

export async function dropAllMixes(): Promise<void> {
  await Promise.all([...mixes.keys()].map(dropMix))
}
