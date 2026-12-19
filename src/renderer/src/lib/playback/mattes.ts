import { create } from 'zustand'
import type { MatteSpec } from '@shared/ai'
import type { Clip, MediaAsset } from '@shared/project'
import { parseCut } from '@engine/ai/mask'
import { matteFrameAt, readMatteIndex, type MatteIndex } from '@engine/ai/matteFile'
import { getBool, getStr } from '@engine/properties'
import { sourceLength } from '@engine/speed'
import type { RawFrame } from '@renderer/components/preview/layers'
import { hasModel, useModels } from '@renderer/features/models'
import { Canceled, ipcMessage, runTask } from '@renderer/features/tasks'
import { invalidate } from './loop'

/**
 * Masks of clips with AI Portrait or Smart Cutout on. They are made once by
 * the main process, stored with the media cache, and read here frame by
 * frame, so the player and the export use exactly the same masks.
 */

interface Entry {
  status: 'working' | 'ready' | 'failed'
  from: number
  to: number
  matte?: Matte
  error?: string
}
/** By media id + what is cut out. */
export const useMattes = create<{ map: Record<string, Entry[]> }>()(() => ({ map: {} }))

export type CutKind = 'portrait' | 'object'
export const cutKind = (clip: Clip): CutKind | null => (getBool(clip, 'smartCutout') && parseCut(getStr(clip, 'cutPoints')) ? 'object' : getBool(clip, 'aiPortrait') ? 'portrait' : null)

function groupOf(clip: Clip, asset: MediaAsset): string | null {
  const kind = cutKind(clip)
  return kind && asset.url && asset.type === 'video' ? `${asset.id}|${kind === 'object' ? getStr(clip, 'cutPoints') : 'portrait'}` : null
}

/** Frames per request: about a third of a second, so seeking stays quick. */
const GROUP = 10
const KEEP = 150
let uid = 0

class Matte {
  private frames = new Map<number, RawFrame>()
  private loading = new Map<number, Promise<void>>()
  private last: { frame: RawFrame; i: number } | null = null
  private readonly id = ++uid

  constructor(
    readonly index: MatteIndex,
    private readonly url: string
  ) {}

  /** The mask for a source time: exact when loaded, otherwise the last one shown while it loads. */
  at(time: number, onReady?: () => void): { source: RawFrame; serial: number } | null {
    const i = matteFrameAt(this.index, time)
    const g = Math.floor(i / GROUP)
    const hit = this.frames.get(i)
    if (hit) this.last = { frame: hit, i }
    else void this.load(g).then(onReady, () => undefined)
    // The next stretch is fetched ahead, for playback.
    if ((i % GROUP) * 2 >= GROUP) void this.load(g + 1).catch(() => undefined)
    return this.last && { source: this.last.frame, serial: this.id * 1e7 + this.last.i }
  }

  /** Makes sure the mask of a source time is loaded (export). */
  async ready(time: number): Promise<void> {
    const i = matteFrameAt(this.index, time)
    if (!this.frames.has(i)) await this.load(Math.floor(i / GROUP))
  }

  private load(g: number): Promise<void> {
    const first = g * GROUP
    if (first >= this.index.count || this.frames.has(first)) return Promise.resolve()
    let p = this.loading.get(g)
    if (!p) {
      p = this.read(first, Math.min(this.index.count, first + GROUP)).finally(() => this.loading.delete(g))
      this.loading.set(g, p)
    }
    return p
  }

  private async read(first: number, end: number): Promise<void> {
    const { offsets, w, h } = this.index
    const res = await fetch(this.url, { headers: { Range: `bytes=${offsets[first]}-${offsets[end] - 1}` } })
    if (!res.ok) throw new Error('The cutout could not be read')
    const bytes = new Uint8Array(await res.arrayBuffer())
    const pictures = await Promise.all(
      Array.from({ length: end - first }, async (_, k): Promise<RawFrame> => {
        const part = bytes.slice(offsets[first + k] - offsets[first], offsets[first + k + 1] - offsets[first])
        const raw = await new Response(new Blob([part]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer()
        if (raw.byteLength !== w * h) throw new Error('The cutout file is damaged')
        return { width: w, height: h, data: new Uint8Array(raw), gray: true }
      })
    )
    pictures.forEach((f, k) => this.frames.set(first + k, f))
    // Whole groups go, oldest first.
    for (const k of this.frames.keys()) {
      if (this.frames.size <= KEEP) break
      const g = Math.floor(k / GROUP) * GROUP
      if (g !== first) for (let i = g; i < g + GROUP; i++) this.frames.delete(i)
    }
  }
}

function covering(clip: Clip, asset: MediaAsset): Entry | undefined {
  const group = groupOf(clip, asset)
  if (!group) return undefined
  const end = Math.min(asset.duration, clip.sourceIn + sourceLength(clip))
  const all = (useMattes.getState().map[group] ?? []).filter((e) => e.from <= clip.sourceIn + 1e-3 && e.to >= end - 1e-3)
  return all.find((e) => e.status === 'ready') ?? all.find((e) => e.status === 'working') ?? all[0]
}
export const matteState = covering

const running = new Map<string, Promise<Matte>>()

function request(clip: Clip, asset: MediaAsset): Promise<Matte> {
  const group = groupOf(clip, asset)!
  // Whole seconds, so small trims don't start over.
  const from = Math.max(0, Math.floor(clip.sourceIn))
  const to = Math.min(asset.duration, Math.ceil(clip.sourceIn + sourceLength(clip)))
  const key = `${group}|${from}|${to}`
  let p = running.get(key)
  if (!p) {
    const put = (e: Entry) => useMattes.setState((s) => ({ map: { ...s.map, [group]: [...(s.map[group] ?? []).filter((x) => x.from !== from || x.to !== to), e] } }))
    put({ status: 'working', from, to })
    const cut = cutKind(clip) === 'object' ? parseCut(getStr(clip, 'cutPoints'))! : null
    const spec: MatteSpec = cut ? { kind: 'object', from, to, at: Math.min(to, Math.max(from, cut.at)), points: cut.points } : { kind: 'portrait', from, to }
    p = runTask(cut ? 'Cutting out the object' : 'Removing the background', async (t) => {
      t.signal.addEventListener('abort', () => void window.filmflora.ai.cancel(t.id))
      const info = await window.filmflora.ai.matte(asset.id, spec, t.id)
      const res = await fetch(info.index)
      if (!res.ok) throw new Error('The cutout could not be read')
      return new Matte(readMatteIndex(await res.arrayBuffer()), info.data)
    })
    running.set(key, p)
    p.then(
      (matte) => put({ status: 'ready', from, to, matte }),
      (err: Error) => put({ status: 'failed', from, to, error: err instanceof Canceled ? 'It was canceled.' : `${ipcMessage(err)}.` })
    ).finally(() => running.delete(key))
  }
  return p
}

export const retryMatte = (clip: Clip, asset: MediaAsset): void => void request(clip, asset).then(() => invalidate(), () => undefined)

const timers = new Set<string>()

/** The mask for the source frame at `time`; null while there is none (yet). */
export function matteAt(clip: Clip, asset: MediaAsset, time: number, onReady?: () => void): { source: RawFrame; serial: number } | null {
  const group = groupOf(clip, asset)
  if (!group) return null
  const e = covering(clip, asset)
  if (e?.matte) return e.matte.at(time, onReady)
  if (!e && !timers.has(group) && hasModel(cutKind(clip)!)) {
    timers.add(group)
    // Wait a moment: the clip may still be being trimmed.
    window.setTimeout(() => {
      timers.delete(group)
      if (!covering(clip, asset)) request(clip, asset).then(() => onReady?.(), () => undefined)
    }, 300)
  }
  return null
}
// Clips that were waiting for a model start as soon as it is there.
useModels.subscribe((s, p) => {
  if (s.installed !== p.installed) invalidate()
})

/** Waits until the exact mask for a source time is loaded (export). */
export async function matteReady(clip: Clip, asset: MediaAsset, time: number): Promise<void> {
  if (!groupOf(clip, asset)) return
  const m = covering(clip, asset)?.matte ?? (await request(clip, asset))
  await m.ready(time)
}

/** Lets go of the masks of media that left the project. */
export function forgetMattes(mediaIds: readonly string[]): void {
  const gone = new Set(mediaIds)
  useMattes.setState((s) => ({ map: Object.fromEntries(Object.entries(s.map).filter(([k]) => !gone.has(k.split('|')[0]))) }))
}
