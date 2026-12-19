import type { Clip, Sequence, Track } from '@shared/project'
import { cropClip } from '@engine/edit'
import { panelProps, type SplitLayout } from '@engine/layouts'
import { clipEnd, findFreeStart } from '@engine/timeline'
import { clipGeometry, setMediaLibrary } from '@renderer/components/preview/layers'
import { makeTrack } from '@renderer/lib/clips'
import { useEditor } from '@renderer/store/editorStore'

/** Selected pictures that can fill the panels of a split screen, in timeline order (then bottom track first). */
export function splitCandidates(seq: Sequence, selected: readonly string[]): Clip[] {
  const ids = new Set(selected)
  const row = (c: Clip) => -seq.tracks.findIndex((t) => t.id === c.trackId)
  return seq.clips
    .filter((c) => ids.has(c.id) && (c.kind === 'video' || c.kind === 'image') && !seq.tracks.find((t) => t.id === c.trackId)?.locked)
    .sort((a, b) => a.start - b.start || row(a) - row(b))
}

const LAYOUT_KEYS = ['posX', 'posY', 'scale', 'rotation', 'cropL', 'cropT', 'cropR', 'cropB']

/**
 * Places `ids` (one per panel) on tracks above each other, starting together,
 * each filling its panel. `trim` cuts them all to the shortest one.
 */
export function applySplit(layout: SplitLayout, ids: string[], gap: number, trim: boolean): void {
  const s = useEditor.getState()
  setMediaLibrary(s.media)
  s.edit((seq) => {
    const picked = ids.map((id) => seq.clips.find((c) => c.id === id)).filter((c): c is Clip => !!c)
    if (picked.length !== layout.panels.length) return null
    const start = Math.min(...picked.map((c) => c.start))
    const length = trim ? Math.min(...picked.map((c) => c.duration)) : Infinity
    const moving = new Set(picked.flatMap((c) => (c.linkedId ? [c.id, c.linkedId] : [c.id])))
    const placed: Clip[] = seq.clips.filter((c) => !moving.has(c.id))
    let tracks: Track[] = seq.tracks

    const fits = (t: Track, c: Clip) => !t.locked && Math.abs(findFreeStart(placed, t.id, c.start, c.duration) - c.start) < 1e-6
    /** Puts `c` on the first free track at or after `from` in `order` (bottom up for pictures); makes one when there is none. */
    const put = (c: Clip, kind: Track['kind'], above: string | null): string => {
      const list = tracks.filter((t) => t.kind === kind)
      const order = kind === 'video' ? [...list].reverse() : list
      const first = above ? order.findIndex((t) => t.id === above) + 1 : 0
      let t = order.slice(first).find((x) => fits(x, c))
      if (!t) {
        t = makeTrack(kind, list.length + 1)
        tracks = kind === 'video' ? [t, ...tracks] : [...tracks, t]
      }
      placed.push({ ...c, trackId: t.id })
      return t.id
    }

    let last: string | null = null
    picked.forEach((c, i) => {
      const bare: Clip = { ...c, props: Object.fromEntries(Object.entries(c.props).filter(([k]) => !LAYOUT_KEYS.includes(k))), keyframes: {} }
      const g = clipGeometry(bare, seq, true)
      const keyframes = Object.fromEntries(Object.entries(c.keyframes).filter(([k]) => !LAYOUT_KEYS.includes(k)))
      const cut = (x: Clip): Clip => {
        const at = { ...x, start }
        return x.duration > length ? (cropClip(at, start, start + length) ?? at) : at
      }
      last = put(cut({ ...c, props: { ...c.props, ...panelProps(layout.panels[i], seq.resolution, g.w, g.h, gap) }, keyframes }), 'video', last)
      const sound = c.linkedId && seq.clips.find((x) => x.id === c.linkedId)
      // Sound keeps its distance to the picture.
      if (sound) {
        const moved = { ...sound, start: Math.max(0, sound.start + start - c.start) }
        put(clipEnd(moved) > start + length ? (cropClip(moved, moved.start, start + length) ?? moved) : moved, 'audio', null)
      }
    })
    return { tracks, clips: placed }
  })
  useEditor.getState().selectClips(ids)
}
