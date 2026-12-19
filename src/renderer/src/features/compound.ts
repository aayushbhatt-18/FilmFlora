import type { Clip, MediaAsset, Sequence } from '@shared/project'
import { fixLinks, withPartners } from '@engine/edit'
import { newId } from '@engine/ids'
import { clipEnd, findFreeStart, sequenceDuration } from '@engine/timeline'
import { activeRenderer } from '@renderer/components/preview/previewStats'
import { mixToFile } from '@renderer/lib/playback/mixdown'
import { makeClip, makeTrack } from '@renderer/lib/clips'
import { useEditor, type ParentTimeline } from '@renderer/store/editorStore'
import { ipcMessage } from './tasks'

/**
 * Compound clips: a group of clips folded into one. The group lives in the
 * media library as an asset with its own timeline (`asset.compound`), so a
 * compound can be reused, retimed, graded and nested like any other clip.
 * Its sound is mixed down in the background, which lets every audio feature
 * (fades, denoise, speed, export) treat it like a file.
 */

const editor = () => useEditor.getState()

const patchAsset = (id: string, p: Partial<MediaAsset>) => useEditor.setState((s) => ({ media: s.media.map((m) => (m.id === id ? { ...m, ...p } : m)) }))

/** Every compound used by `seq`, directly or inside another. */
export function compoundsIn(seq: Sequence, media: readonly MediaAsset[], found = new Set<string>()): Set<string> {
  for (const c of seq.clips) {
    const a = c.mediaId ? media.find((m) => m.id === c.mediaId) : undefined
    if (!a?.compound || found.has(a.id)) continue
    found.add(a.id)
    compoundsIn(a.compound, media, found)
  }
  return found
}

// ------------------------------------------------------------ sound and thumbnail

const rendering = new Map<string, Promise<void>>()

/** Mixes the sound of a compound again and refreshes its thumbnail. */
export function refreshCompound(id: string): Promise<void> {
  const before = rendering.get(id) ?? Promise.resolve()
  const run = before.then(async () => {
    const asset = editor().media.find((m) => m.id === id)
    if (!asset?.compound) return
    const seq = asset.compound
    const duration = sequenceDuration(seq)
    try {
      const r = activeRenderer()
      if (r && duration > 0) {
        const W = 320
        const H = Math.max(2, Math.round((W * seq.resolution.height) / seq.resolution.width))
        patchAsset(id, { thumbUrl: r.capture(seq, Math.min(duration / 2, 1), { media: editor().media, useProxies: true }, W, H).toDataURL('image/jpeg', 0.8) })
      }
      const mix = await mixToFile({ seq, media: editor().media, from: 0, to: duration })
      if (editor().media.find((m) => m.id === id)?.compound !== seq) return void (mix && window.filmflora.mix.cancel(mix))
      if (!mix) patchAsset(id, { audio: undefined, waveform: undefined, hasAudio: false })
      else patchAsset(id, { ...(await window.filmflora.media.compoundAudio(id, mix)), hasAudio: true })
    } catch (err) {
      editor().pushToast(`The sound of "${asset.name}" could not be prepared: ${ipcMessage(err)}`, 'warning')
    }
  })
  rendering.set(id, run)
  void run.finally(() => rendering.get(id) === run && rendering.delete(id))
  return run
}

/** Waits until every compound's sound is up to date (export). */
export const compoundsReady = async (): Promise<void> => void (await Promise.all(rendering.values()))

// ------------------------------------------------------------ making and opening

/** Folds the selected clips (with their linked partners) into one compound clip. */
export function createCompound(): void {
  const s = editor()
  const locked = new Set(s.sequence.tracks.filter((t) => t.locked).map((t) => t.id))
  const ids = withPartners(s.sequence.clips, s.selectedClipIds)
  const picked = s.sequence.clips.filter((c) => ids.has(c.id) && !locked.has(c.trackId))
  if (picked.length === 0) {
    s.pushToast('Select the clips to combine first.', 'warning')
    return
  }
  const t0 = Math.min(...picked.map((c) => c.start))
  const t1 = Math.max(...picked.map(clipEnd))
  const used = new Set(picked.map((c) => c.trackId))
  const tracks = s.sequence.tracks.filter((t) => used.has(t.id))
  // The editor always shows at least one track of each kind.
  const inner: Sequence = {
    ...s.sequence,
    id: newId('seq'),
    tracks: [...(tracks.some((t) => t.kind === 'video') ? [] : [makeTrack('video', 1)]), ...tracks, ...(tracks.some((t) => t.kind === 'audio') ? [] : [makeTrack('audio', 1)])].map((t) => ({ ...t, solo: undefined })),
    clips: fixLinks(picked.map((c) => ({ ...c, start: c.start - t0 }))),
    markers: [],
    masterVolume: undefined
  }
  const n = s.media.filter((m) => m.compound).length + 1
  const hasVideo = picked.some((c) => c.kind !== 'audio')
  const hasAudio = picked.some((c) => c.kind === 'audio')
  const asset: MediaAsset = {
    id: `media_${crypto.randomUUID()}`,
    name: `Compound ${n}`,
    type: hasVideo ? 'video' : 'audio',
    compound: { ...inner, name: `Compound ${n}` },
    duration: t1 - t0,
    width: inner.resolution.width,
    height: inner.resolution.height,
    hasAudio,
    hue: 265,
    folder: '',
    addedAt: Date.now()
  }
  useEditor.setState((st) => ({ media: [...st.media, asset] }))
  let made = ''
  s.edit((seq) => {
    const gone = new Set(picked.map((c) => c.id))
    let clips = seq.clips.filter((c) => !gone.has(c.id))
    let list = seq.tracks
    const place = (kind: 'video' | 'audio'): Clip => {
      const own = list.filter((t) => t.kind === kind && used.has(t.id))
      // Pictures go to the lowest of the tracks they came from, sound to the topmost.
      let track = kind === 'video' ? own[own.length - 1] : own[0]
      if (!track || Math.abs(findFreeStart(clips, track.id, t0, t1 - t0) - t0) > 1e-6) {
        track = makeTrack(kind, list.filter((t) => t.kind === kind).length + 1)
        list = kind === 'video' ? [track, ...list] : [...list, track]
      }
      const c = makeClip({ trackId: track.id, kind, name: asset.name, mediaId: asset.id, start: t0, duration: t1 - t0, hue: 265 })
      clips = [...clips, c]
      return c
    }
    const v = hasVideo ? place('video') : null
    const a = hasAudio ? place('audio') : null
    if (v && a) {
      v.linkedId = a.id
      a.linkedId = v.id
    }
    made = (v ?? a)!.id
    return { tracks: list, clips: fixLinks(clips) }
  })
  editor().selectClip(made)
  void refreshCompound(asset.id)
}

/** Opens a compound's own timeline in the editor. */
export function openCompound(assetId: string): void {
  const s = editor()
  const asset = s.media.find((m) => m.id === assetId)
  if (!asset?.compound || s.parents.some((p) => p.assetId === assetId)) return
  const parent: ParentTimeline = { assetId, name: asset.name, sequence: s.sequence, past: s.past, future: s.future, selectedClipIds: s.selectedClipIds, playhead: s.playhead, inPoint: s.inPoint, outPoint: s.outPoint }
  // Open at the moment the playhead shows.
  const clip = s.sequence.clips.find((c) => c.mediaId === assetId && s.playhead >= c.start && s.playhead < clipEnd(c))
  useEditor.setState({
    parents: [...s.parents, parent],
    sequence: asset.compound,
    past: [],
    future: [],
    selectedClipIds: [],
    playhead: clip && !clip.ramp && !clip.reversed ? clip.sourceIn + (s.playhead - clip.start) * clip.speed : 0,
    inPoint: null,
    outPoint: null,
    playing: false,
    cropClipId: null,
    playerTool: null,
    matteId: null,
    editingTextId: null,
    lastCommit: { key: null, at: 0 }
  })
}

/** Media with the compound being edited brought up to date (the open timeline is a working copy). */
export function mediaWithOpen(s: ReturnType<typeof editor>): MediaAsset[] {
  let media = s.media
  let seq = s.sequence
  for (let i = s.parents.length - 1; i >= 0; i--) {
    const id = s.parents[i].assetId
    const current = seq
    media = media.map((m) => (m.id === id ? { ...m, compound: current, duration: Math.max(sequenceDuration(current), 1 / current.fps), width: current.resolution.width, height: current.resolution.height } : m))
    seq = s.parents[i].sequence
  }
  return media
}

/** Goes back out of open compounds until `depth` remain open. */
export function closeCompound(depth = editor().parents.length - 1): void {
  const s = editor()
  if (s.parents.length <= depth || depth < 0) return
  const closed = s.parents.slice(depth)
  const p = closed[0]
  const media = mediaWithOpen(s)
  const changed = closed.filter((c) => media.find((m) => m.id === c.assetId)?.compound !== s.media.find((m) => m.id === c.assetId)?.compound)
  useEditor.setState({
    media,
    parents: s.parents.slice(0, depth),
    sequence: p.sequence,
    past: p.past,
    future: p.future,
    selectedClipIds: p.selectedClipIds,
    playhead: p.playhead,
    inPoint: p.inPoint,
    outPoint: p.outPoint,
    playing: false,
    cropClipId: null,
    playerTool: null,
    matteId: null,
    editingTextId: null,
    lastCommit: { key: null, at: 0 },
    dirty: s.dirty || changed.length > 0
  })
  // Innermost first: outer mixes contain the inner ones.
  void (async () => {
    for (const c of [...changed].reverse()) await refreshCompound(c.assetId)
  })()
}

/** True when placing `asset` into the open timeline would put a compound inside itself. */
export function wouldNestItself(asset: MediaAsset): boolean {
  const s = editor()
  if (!asset.compound) return false
  const inside = compoundsIn(asset.compound, s.media, new Set([asset.id]))
  return s.parents.some((p) => inside.has(p.assetId))
}

/** Replaces a compound clip with the clips it contains. */
export function ungroupCompound(clipId: string): void {
  const s = editor()
  const clip = s.sequence.clips.find((c) => c.id === clipId)
  const asset = s.media.find((m) => m.id === clip?.mediaId)
  if (!clip || !asset?.compound) return
  if (clip.ramp || clip.reversed || Math.abs(clip.speed - 1) > 1e-6) {
    s.pushToast('Set the clip back to normal speed before separating it.', 'warning')
    return
  }
  const inner = asset.compound
  const window = { from: clip.sourceIn, to: clip.sourceIn + clip.duration }
  const ids = new Map(inner.clips.map((c) => [c.id, newId('clip')]))
  const pasted: string[] = []
  s.edit((seq) => {
    const partner = clip.linkedId
    const rest = seq.clips.filter((c) => c.id !== clip.id && c.id !== partner)
    let list = seq.tracks
    const clips = [...rest]
    // Tracks keep their order: each inner track goes to the first free track at or above the previous one.
    const used = new Set<string>()
    for (const t of [...inner.tracks].reverse()) {
      const own = inner.clips.filter((c) => c.trackId === t.id && c.start < window.to - 1e-6 && clipEnd(c) > window.from + 1e-6)
      if (own.length === 0) continue
      const moved = own.map((c) => ({ ...c, id: ids.get(c.id)!, linkedId: c.linkedId && ids.get(c.linkedId), start: c.start - window.from + clip.start }))
      const fits = (id: string) => !used.has(id) && moved.every((m) => !clips.some((c) => c.trackId === id && c.start < clipEnd(m) - 1e-6 && clipEnd(c) > m.start + 1e-6))
      const sameKind = list.filter((x) => x.kind === t.kind && !x.locked)
      let target = (t.kind === 'video' ? [...sameKind].reverse() : sameKind).find((x) => fits(x.id))
      if (!target) {
        target = makeTrack(t.kind, list.filter((x) => x.kind === t.kind).length + 1)
        list = t.kind === 'video' ? [target, ...list] : [...list, target]
      }
      used.add(target.id)
      for (const m of moved) {
        clips.push({ ...m, trackId: target.id, start: Math.max(0, m.start) })
        pasted.push(m.id)
      }
    }
    return { tracks: list, clips: fixLinks(clips) }
  })
  editor().selectClips(pasted)
}
