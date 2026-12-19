import { randomUUID } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import type { ImportFailure, ImportFailureCode, ImportResult, ImportedMedia, RestoreResult } from '@shared/media'
import type { MediaRef } from '@shared/projectFile'
import { extensionOf, isSupportedPath } from '@shared/media'
import { ffprobe, probeSvg } from './probe'
import { ProcessError } from './process'

/** File-system and probe step of an import. Pure Node: no Electron APIs. */

const PROBE_CONCURRENCY = 4
const MAX_FOLDER_FILES = 5000
const MAX_FOLDER_DEPTH = 8

function failure(path: string, code: ImportFailureCode, reason: string): ImportFailure {
  return { path, name: basename(path), code, reason }
}

/** Maps low-level errors to messages a user can act on. */
export function describeError(path: string, err: unknown): ImportFailure {
  const e = err as NodeJS.ErrnoException
  if (e?.code === 'ENOENT') return failure(path, 'not-found', 'The file could not be found. It may have been moved, renamed or deleted, or the drive is disconnected.')
  if (e?.code === 'EACCES' || e?.code === 'EPERM') return failure(path, 'permission', 'FilmFlora does not have permission to read this file.')
  if (e?.code === 'EISDIR') return failure(path, 'unsupported', 'This is a folder. Use Import Media Folder to import its contents.')
  let detail = err instanceof ProcessError ? err.message : err instanceof Error ? err.message : String(err)
  // FFmpeg prefixes errors with the input path; the dialog already shows the file name.
  if (detail.startsWith(`${path}: `)) detail = detail.slice(path.length + 2)
  return failure(path, 'unreadable', `FilmFlora can't read this file. It may be damaged or use a codec that isn't supported. (${detail})`)
}

export async function importOne(ffprobePath: string, path: string, id = `media_${randomUUID()}`): Promise<ImportedMedia | ImportFailure> {
  const full = resolve(path)
  if (!isSupportedPath(full)) {
    const ext = extensionOf(full)
    return failure(full, 'unsupported', ext ? `.${ext} files aren't supported.` : "Files without an extension aren't supported.")
  }
  try {
    const st = await stat(full)
    if (st.isDirectory()) return describeError(full, Object.assign(new Error('dir'), { code: 'EISDIR' }))
    if (st.size === 0) return failure(full, 'empty', 'The file is empty (0 bytes).')
    const probe = extensionOf(full) === 'svg' ? await probeSvg(full) : await ffprobe(ffprobePath, full)
    if (probe.type !== 'image' && probe.duration <= 0) return failure(full, 'unreadable', 'The file has no playable duration.')
    return { id, path: full, name: basename(full), size: st.size, mtimeMs: st.mtimeMs, probe }
  } catch (err) {
    return describeError(full, err)
  }
}

/** Probes files with bounded concurrency; one bad file never fails the batch. */
export async function importPaths(ffprobePath: string, paths: string[]): Promise<ImportResult> {
  const unique = Array.from(new Set(paths.map((p) => resolve(p))))
  const results: (ImportedMedia | ImportFailure)[] = new Array(unique.length)
  let next = 0
  const worker = async () => {
    while (next < unique.length) {
      const i = next++
      results[i] = await importOne(ffprobePath, unique[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, unique.length) }, worker))
  const imported: ImportedMedia[] = []
  const failed: ImportFailure[] = []
  for (const r of results) ('probe' in r ? imported : failed).push(r as never)
  return { imported, failed }
}

/**
 * Finds a project's media again under its old ids: at its saved path, else
 * next to the project (`relative` to `base`). Reports what is gone or unreadable.
 */
export async function restorePaths(ffprobePath: string, refs: MediaRef[], base: string | null): Promise<RestoreResult> {
  const imported: ImportedMedia[] = []
  const missing: RestoreResult['missing'] = []
  let next = 0
  const worker = async () => {
    while (next < refs.length) {
      const ref = refs[next++]
      let r = await importOne(ffprobePath, ref.path, ref.id)
      if (!('probe' in r) && r.code === 'not-found' && base && ref.relative) {
        const near = await importOne(ffprobePath, resolve(base, ref.relative), ref.id)
        if ('probe' in near) r = near
      }
      if ('probe' in r) imported.push(r)
      else missing.push({ id: ref.id, reason: r.reason })
    }
  }
  await Promise.all(Array.from({ length: Math.min(PROBE_CONCURRENCY, refs.length) }, worker))
  return { imported, missing }
}

/** Recursively lists supported media in a folder (skips hidden entries, bounded depth/count). */
export async function walkFolder(root: string): Promise<{ paths: string[]; skipped: number }> {
  const paths: string[] = []
  let skipped = 0
  const visit = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_FOLDER_DEPTH || paths.length >= MAX_FOLDER_FILES) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return // unreadable sub-folder: skip, keep going
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) await visit(full, depth + 1)
      else if (entry.isFile()) {
        if (!isSupportedPath(full)) skipped++
        else if (paths.length < MAX_FOLDER_FILES) paths.push(full)
      }
    }
  }
  await visit(resolve(root), 0)
  return { paths, skipped }
}
