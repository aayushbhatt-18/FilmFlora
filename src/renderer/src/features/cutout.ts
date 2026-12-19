import type { Clip } from '@shared/project'
import { formatCut, parseCut } from '@engine/ai/mask'
import { newId } from '@engine/ids'
import { sourceTimeAt } from '@engine/playback'
import { getStr } from '@engine/properties'
import { clipEnd, findFreeStart } from '@engine/timeline'
import { makeTrack } from '@renderer/lib/clips'
import { useEditor } from '@renderer/store/editorStore'

/** AI Portrait and Smart Cutout: switching them on, and the tool for clicking on an object. */

const editor = () => useEditor.getState()
const clipById = (id: string): Clip | undefined => editor().sequence.clips.find((c) => c.id === id)

export function setPortrait(clipId: string, on: boolean): void {
  // A clip is cut out one way or the other.
  editor().setClipProps(clipId, on ? { aiPortrait: true, smartCutout: false } : { aiPortrait: false })
}

/** Opens the player tool for clicking on the object. */
export function startCutout(clipId: string): void {
  const s = editor()
  const c = clipById(clipId)
  if (!c) return
  const before = parseCut(getStr(c, 'cutPoints'))
  if (s.playhead < c.start || s.playhead >= clipEnd(c)) s.seek(c.start)
  const at = sourceTimeAt(c, editor().playhead - c.start)
  // Clicks belong to one frame: they are offered again only on that frame.
  const same = before && Math.abs(before.at - at) < 0.02
  s.setPlayerTool({ kind: 'cut', clipId, at, points: same ? before.points : [], keep: true })
}

/** Switches Smart Cutout; the first time, the object has to be chosen. */
export function setCutout(clipId: string, on: boolean): void {
  const c = clipById(clipId)
  if (!c) return
  if (on && !parseCut(getStr(c, 'cutPoints'))) return startCutout(clipId)
  editor().setClipProps(clipId, on ? { smartCutout: true, aiPortrait: false } : { smartCutout: false })
}

export function applyCutout(): void {
  const tool = editor().playerTool
  if (tool?.kind !== 'cut' || !tool.points.some((p) => p.keep)) return
  editor().setClipProps(tool.clipId, { smartCutout: true, aiPortrait: false, cutPoints: formatCut(tool.at, tool.points) })
  editor().setPlayerTool(null)
}

/** Puts a blurred copy of the clip under its cutout, so only the background is blurred. */
export function blurBehind(clipId: string): void {
  const c = clipById(clipId)
  if (!c) return
  const id = newId('clip')
  editor().edit((seq) => {
    const i = seq.tracks.findIndex((t) => t.id === c.trackId)
    let tracks = seq.tracks
    const below = tracks.slice(i + 1).find((t) => t.kind === 'video' && !t.locked && t.role !== 'subtitles')
    let trackId = below && Math.abs(findFreeStart(seq.clips, below.id, c.start, c.duration) - c.start) < 1e-6 ? below.id : null
    if (!trackId) {
      const t = makeTrack('video', tracks.filter((x) => x.kind === 'video').length + 1)
      trackId = t.id
      tracks = [...tracks.slice(0, i + 1), t, ...tracks.slice(i + 1)]
    }
    const copy: Clip = {
      ...c,
      id,
      trackId,
      name: `${c.name} (Background)`,
      linkedId: undefined,
      transitionIn: undefined,
      track: undefined,
      effects: [...c.effects, { presetId: 'gaussian-haze', name: 'Gaussian Haze', category: 'effect' }],
      props: { ...c.props, aiPortrait: false, smartCutout: false, dropShadow: false, 'fx.gaussian-haze.radius': 24 }
    }
    return { tracks, clips: [...seq.clips, copy] }
  })
}
