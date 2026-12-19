import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, open, rename, rm, stat, statfs } from 'node:fs/promises'
import { join } from 'node:path'
import { MODELS, modelBytes, type ModelFile, type ModelId, type ModelSpec, type ModelState } from '@shared/ai'
import { AbortError } from '../media/process'

/** Downloads, checks and removes AI models. Nothing is downloaded unless the user asks for it. */

type Fetch = (url: string, init: { headers: Record<string, string>; signal?: AbortSignal }) => Promise<Response>
interface Hooks {
  signal?: AbortSignal
  onProgress?: (p: number) => void
}

const sizeOf = (p: string) => stat(p).then((s) => s.size, () => -1)
const LOST = 'The connection was lost. Try again to continue the download'

export class ModelStore {
  private active = new Set<ModelId>()

  constructor(
    readonly dir: string,
    private readonly fetcher: Fetch,
    private readonly catalog: readonly ModelSpec[] = MODELS
  ) {}

  private spec(id: ModelId): ModelSpec {
    const s = this.catalog.find((m) => m.id === id)
    if (!s) throw new Error('Unknown model')
    return s
  }

  /** File paths of an installed model. Throws when it is missing. */
  async paths(id: ModelId): Promise<string[]> {
    const s = this.spec(id)
    if (!(await this.installed(id))) throw new Error(`The "${s.name}" model has not been downloaded yet`)
    return s.files.map((f) => join(this.dir, f.name))
  }

  /** Files get their final name only after the checksum matched, so comparing sizes is enough here. */
  async installed(id: ModelId): Promise<boolean> {
    const ok = await Promise.all(this.spec(id).files.map(async (f) => (await sizeOf(join(this.dir, f.name))) === f.bytes))
    return ok.every(Boolean)
  }

  async list(): Promise<ModelState[]> {
    return Promise.all(this.catalog.map(async (m) => ({ id: m.id, installed: await this.installed(m.id) })))
  }

  async remove(id: ModelId): Promise<void> {
    for (const f of this.spec(id).files) for (const n of [f.name, `${f.name}.part`]) await rm(join(this.dir, n), { force: true })
  }

  async download(id: ModelId, o: Hooks = {}): Promise<void> {
    if (this.active.has(id)) throw new Error('This model is already being downloaded')
    this.active.add(id)
    try {
      const spec = this.spec(id)
      await mkdir(this.dir, { recursive: true })
      const total = modelBytes(spec)
      const disk = await statfs(this.dir).catch(() => null)
      if (disk && disk.bavail * disk.bsize < total * 1.05) throw new Error(`There is not enough free disk space. The model needs ${Math.ceil(total / 1e6)} MB`)
      let before = 0
      for (const f of spec.files) {
        const path = join(this.dir, f.name)
        if ((await sizeOf(path)) !== f.bytes) await this.fetchFile(f, path, o.signal, (n) => o.onProgress?.((before + n) / total))
        before += f.bytes
      }
    } finally {
      this.active.delete(id)
    }
  }

  private async fetchFile(f: ModelFile, path: string, signal: AbortSignal | undefined, progress: (bytes: number) => void): Promise<void> {
    const part = `${path}.part`
    // Continue an interrupted download.
    let have = Math.max(0, await sizeOf(part))
    if (have >= f.bytes) have = 0
    let res: Response
    try {
      res = await this.fetcher(f.url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal })
    } catch {
      if (signal?.aborted) throw new AbortError()
      throw new Error('The download server could not be reached. Check the internet connection and try again')
    }
    if (!res.ok || !res.body) throw new Error(`The download server answered with an error (${res.status}). Try again later`)
    if (res.status !== 206) have = 0
    const hash = createHash('sha256')
    if (have) for await (const c of createReadStream(part)) hash.update(c as Buffer)

    const reader = res.body.getReader()
    const file = await open(part, have ? 'a' : 'w')
    let bytes = have
    try {
      for (;;) {
        const { done, value } = await reader.read().catch(() => {
          throw signal?.aborted ? new AbortError() : new Error(LOST)
        })
        if (signal?.aborted) throw new AbortError()
        if (done) break
        hash.update(value)
        await file.writeFile(value)
        bytes += value.length
        progress(bytes)
      }
    } finally {
      await file.close()
      void reader.cancel().catch(() => undefined)
    }
    if (bytes < f.bytes) throw new Error(LOST)
    if (bytes !== f.bytes || hash.digest('hex') !== f.sha256) {
      await rm(part, { force: true })
      throw new Error('The downloaded file is damaged and was deleted. Try again')
    }
    await rename(part, path)
  }
}
