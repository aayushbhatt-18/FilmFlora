import type { Clip, MediaAsset, Sequence } from '@shared/project'
import { transitionAt } from '@engine/effects/applied'
import { sourceTimeAt } from '@engine/playback'
import { getNum, getStr } from '@engine/properties'
import { speedAt } from '@engine/speed'
import { assetOf, clipGeometry, nestedFrame, setMediaLibrary, visibleClipsAt, type FrameOptions, type FrameProvider, type RawFrame } from '@renderer/components/preview/layers'
import { oneFrameLater } from '@renderer/components/preview/prep'
import { matteReady } from '@renderer/lib/playback/mattes'

/**
 * Exact source frames for the export. Before a frame is drawn, everything the
 * compositor will ask for at that time is fetched from the main process's
 * decoders; the compositor then finds it here synchronously.
 */

interface Want {
  clip: Clip
  asset: MediaAsset
  time: number
  /** Nested clips are drawn at sizes we don't follow: always full size. */
  nested: boolean
}

interface Source {
  id: Promise<string>
  width: number
  height: number
  /** Frames loaded or on their way. */
  frames: Map<number, Promise<RawFrame>>
  ready: Map<number, RawFrame>
  lastUsed: number
}

export class ExportFrames implements FrameProvider {
  private sources = new Map<string, Source>()
  private tick = 0
  private missed: Want[] = []

  constructor(
    private readonly opts: FrameOptions,
    /** Output pixels per project pixel. */
    private readonly scale: number
  ) {}

  private wants(seq: Sequence, t: number, opts: FrameOptions, out: Want[] = [], depth = 0): Want[] {
    const add = (clip: Clip) => {
      const asset = assetOf(clip)
      if (!asset) return
      if (asset.compound) {
        if (depth >= 8) return
        const inner = nestedFrame(clip, asset.compound, t, opts)
        this.wants(inner.seq, inner.t, inner.opts, out, depth + 1)
      } else if (asset.url && asset.type === 'video' && clip.kind !== 'audio') {
        const local = t - clip.start
        out.push({ clip, asset, time: sourceTimeAt(clip, local), nested: depth > 0 })
        if (getStr(clip, 'slowMotion') !== 'Off' && clip.kind === 'video' && asset.fps && asset.fps * speedAt(clip, local) < seq.fps * 0.99) {
          const next = oneFrameLater(clip, asset.fps)
          out.push({ clip: next, asset, time: sourceTimeAt(next, local), nested: depth > 0 })
        }
      }
    }
    for (const clip of visibleClipsAt(seq, t)) {
      add(clip)
      const tr = transitionAt(seq, clip, t)
      if (tr?.beforeCut) add(tr.to)
      else if (tr?.from) add(tr.from)
    }
    return out
  }

  private fpsOf = (a: MediaAsset) => (a.fps && a.fps > 0 ? a.fps : 30)
  private frameOf = (w: Pick<Want, 'asset' | 'time'>) => Math.max(0, Math.floor(w.time * this.fpsOf(w.asset) + 1e-6))

  /** Large sources are decoded at the largest size the clip is shown at; smaller pictures are never enlarged here. */
  private sizeFor({ clip, asset, nested }: Want, seq: Sequence): [number, number] {
    const w = asset.width ?? 1280
    const h = asset.height ?? 720
    if (nested) return [w, h]
    const zoom = Math.max(getNum(clip, 'scale'), ...(clip.keyframes.scale ?? []).map((k) => k.v)) / 100
    const motion = getStr(clip, 'motionIn') !== 'None' || getStr(clip, 'motionOut') !== 'None' ? 1.5 : 1
    const g = clipGeometry({ ...clip, props: { ...clip.props, cropL: 0, cropR: 0, cropT: 0, cropB: 0 }, keyframes: {} }, seq, true)
    const k = Math.min(1, (g.w * this.scale * Math.max(0.05, zoom) * motion) / w)
    return k > 0.8 ? [w, h] : [Math.max(2, Math.round((w * k) / 2) * 2), Math.max(2, Math.round((h * k) / 2) * 2)]
  }

  private load(want: Want, seq: Sequence): Promise<RawFrame> {
    const { clip, asset } = want
    let s = this.sources.get(clip.id)
    if (!s) {
      const [width, height] = this.sizeFor(want, seq)
      s = { id: window.filmflora.export.openSource(asset.id, width, height), width, height, frames: new Map(), ready: new Map(), lastUsed: this.tick }
      this.sources.set(clip.id, s)
    }
    s.lastUsed = this.tick
    const n = this.frameOf(want)
    let p = s.frames.get(n)
    if (!p) {
      const src = s
      p = src.id
        .then((id) => window.filmflora.export.readSource(id, n, clip.reversed))
        .then((data) => {
          const f: RawFrame = { width: src.width, height: src.height, data: new Uint8Array(data) }
          src.ready.set(n, f)
          return f
        })
      // Reported when the frame is needed; a prefetch may fail unseen.
      p.catch(() => undefined)
      s.frames.set(n, p)
    }
    return p
  }

  /** Fetches everything needed to draw `t`. */
  async prepare(seq: Sequence, t: number): Promise<void> {
    this.tick++
    this.missed = []
    setMediaLibrary(this.opts.media)
    const wants = this.wants(seq, t, this.opts)
    await this.fetch(wants, seq)
    // Forget what is no longer needed. Frames a little ahead were prefetched.
    for (const [id, s] of this.sources) {
      const used = wants.filter((w) => w.clip.id === id).map(this.frameOf)
      if (used.length > 0) for (const n of [...s.frames.keys()]) if (!used.includes(n) && Math.min(...used.map((u) => Math.abs(u - n))) > 40) this.forget(s, n)
      if (used.length > 0) for (const n of [...s.ready.keys()]) if (wants.some((w) => w.clip.id === id && (w.clip.reversed ? n > this.frameOf(w) : n < this.frameOf(w)))) this.forget(s, n)
      if (this.tick - s.lastUsed > 30) {
        this.sources.delete(id)
        void s.id.then((x) => window.filmflora.export.closeSource(x)).catch(() => undefined)
      }
    }
  }

  private forget(s: Source, n: number): void {
    s.frames.delete(n)
    s.ready.delete(n)
  }

  private async fetch(wants: Want[], seq: Sequence): Promise<void> {
    await Promise.all(
      wants.map(async (w) => {
        try {
          await this.load(w, seq)
        } catch (err) {
          throw new Error(`"${w.asset.name}" could not be read: ${(err as Error).message}`)
        }
        await matteReady(w.clip, w.asset, this.shown(w))
      })
    )
  }

  /** Starts fetching a later frame without waiting for it. */
  prefetch(seq: Sequence, t: number): void {
    for (const w of this.wants(seq, t, this.opts)) void this.load(w, seq).catch(() => undefined)
  }

  /** A moment inside the frame, so rounding can't reach a neighbour. */
  private shown = (w: Pick<Want, 'asset' | 'time'>) => (this.frameOf(w) + 0.01) / this.fpsOf(w.asset)

  frame(clip: Clip, asset: MediaAsset, sourceTime: number): { source: RawFrame; serial: number; time: number } | undefined {
    const w = { clip, asset, time: sourceTime, nested: clip.id.includes('/') }
    const n = this.frameOf(w)
    const source = this.sources.get(clip.id)?.ready.get(n)
    if (!source) {
      this.missed.push(w)
      return undefined
    }
    return { source, serial: n + 1, time: this.shown(w) }
  }

  /** Fetches frames the last drawing asked for unexpectedly. True = draw again. */
  async repair(seq: Sequence): Promise<boolean> {
    if (this.missed.length === 0) return false
    const wants = this.missed
    this.missed = []
    await this.fetch(wants, seq)
    return true
  }

  close(): void {
    for (const s of this.sources.values()) void s.id.then((id) => window.filmflora.export.closeSource(id)).catch(() => undefined)
    this.sources.clear()
  }
}
