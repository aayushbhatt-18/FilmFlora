import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { bins, makeTempDir, makeVideo, removeDir } from '../helpers/fixtures'

vi.mock('electron', () => ({ app: { getPath: () => dir, isPackaged: false }, BrowserWindow: {}, dialog: {} }))
let dir = ''
const { findByName, writeSafely } = await import('../../src/main/projects')
const { restorePaths } = await import('../../src/main/media/importer')

beforeAll(async () => {
  dir = await makeTempDir()
})
afterAll(() => removeDir(dir))

describe('projects on disk', () => {
  it('replaces a file in one step and leaves nothing behind', async () => {
    const p = join(dir, 'a.ffproj')
    await writeSafely(p, 'one')
    await writeSafely(p, "two")
    expect(await readFile(p, 'utf8')).toBe('two')
    expect((await readdir(dir)).filter((f) => f.endsWith('.tmp'))).toEqual([])
    await expect(writeSafely(join(dir, 'nowhere', 'b.ffproj'), 'x')).rejects.toThrow()
  })

  it('finds media by path, then beside the moved project, and reports the rest', async () => {
    const media = join(dir, 'proj', 'media')
    await mkdir(media, { recursive: true })
    const clip = join(media, 'clip.mp4')
    await makeVideo(clip)
    const refs = [
      { id: 'a', path: clip, relative: 'media/clip.mp4' },
      { id: 'b', path: join(dir, 'gone.mp4') }
    ]
    const first = await restorePaths(bins().ffprobe, refs, join(dir, 'proj'))
    expect(first.imported.map((m) => m.id)).toEqual(['a'])
    expect(first.missing.map((m) => m.id)).toEqual(['b'])
    await rename(join(dir, 'proj'), join(dir, 'moved'))
    const second = await restorePaths(bins().ffprobe, refs, join(dir, 'moved'))
    expect(second.imported[0].path).toBe(join(dir, 'moved', 'media', 'clip.mp4'))
  })

  it('searches folders by file name', async () => {
    const deep = join(dir, 'search', 'in', 'here')
    await mkdir(deep, { recursive: true })
    await writeFile(join(deep, 'Photo.JPG'), 'x')
    const wanted = [{ id: 'p', name: 'photo.jpg' }, { id: 'q', name: 'other.png' }]
    expect(await findByName(join(dir, 'search'), wanted, true)).toEqual({ p: join(deep, 'Photo.JPG') })
    expect(await findByName(join(dir, 'search'), wanted, false)).toEqual({})
  })
})
