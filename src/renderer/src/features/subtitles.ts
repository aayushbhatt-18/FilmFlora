import type { Clip, PropValue, Sequence } from '@shared/project'
import { getStr } from '@engine/properties'
import { fitCues, formatSrt, formatVtt, parseSubtitles, type Cue } from '@engine/subtitles'
import { fitTemplate, titleTemplate } from '@engine/text/templates'
import { clipEnd, minDuration } from '@engine/timeline'
import { useEditor } from '@renderer/store/editorStore'
import { makeClip, makeTrack } from '@renderer/lib/clips'

/**
 * Subtitles are title clips on tracks marked `role: 'subtitles'`, so the
 * timeline, the Inspector, undo and the compositor all treat them like any
 * other title; this module adds list editing and file import/export.
 */

export const subtitleClips = (seq: Sequence): Clip[] => {
  const tracks = new Set(seq.tracks.filter((t) => t.role === 'subtitles').map((t) => t.id))
  return seq.clips.filter((c) => tracks.has(c.trackId) && c.kind === 'title').sort((a, b) => a.start - b.start)
}

export const DEFAULT_CAPTION_STYLE = 'subtitles/caption-default'

const styleProps = (seq: Sequence, styleId: string): Record<string, PropValue> => {
  const { text: _text, ...look } = titleTemplate(styleId)?.props ?? {}
  return fitTemplate(look, seq.resolution.width, seq.resolution.height) as Record<string, PropValue>
}

const cueClip = (trackId: string, cue: Cue, look: Record<string, PropValue>): Clip =>
  makeClip({
    trackId,
    kind: 'title',
    name: 'Subtitle',
    start: cue.start,
    duration: cue.end - cue.start,
    hue: 275,
    props: { ...look, text: cue.text, ...(cue.words?.length ? { wordTimes: cue.words.join(',') } : {}) }
  })

/** Adds cues as subtitles. `replace` removes the existing ones first; otherwise cues only fill free time. Returns how many were added. */
export function addCues(cues: readonly Cue[], opts: { replace?: boolean; offset?: number; styleId?: string; trackName?: string } = {}): number {
  let added = 0
  useEditor.getState().edit((seq) => {
    const look = styleProps(seq, opts.styleId ?? DEFAULT_CAPTION_STYLE)
    let tracks = seq.tracks
    let track = tracks.find((t) => t.role === 'subtitles' && !t.locked)
    if (!track) {
      track = { ...makeTrack('video', 1, opts.trackName ?? 'Subtitles'), role: 'subtitles', height: 'compact' }
      tracks = [track, ...tracks]
    }
    const id = track.id
    const kept = opts.replace ? seq.clips.filter((c) => c.trackId !== id) : seq.clips
    const busy = kept.filter((c) => c.trackId === id)
    const fresh = fitCues(cues, seq.fps, opts.offset).filter((c) => !busy.some((b) => b.start < c.end - 1e-6 && clipEnd(b) > c.start + 1e-6))
    added = fresh.length
    return added ? { tracks, clips: [...kept, ...fresh.map((c) => cueClip(id, c, look))] } : null
  })
  return added
}

/** Adds one empty subtitle at the playhead (or in the next gap). Returns its clip id. */
export function addSubtitleAtPlayhead(): string | null {
  const s = useEditor.getState()
  const existing = subtitleClips(s.sequence)
  let start = Math.round(s.playhead * s.sequence.fps) / s.sequence.fps
  for (const c of existing) if (start >= c.start - 1e-6 && start < clipEnd(c) - 1e-6) start = clipEnd(c)
  const next = existing.find((c) => c.start > start + 1e-6)
  const end = Math.min(start + 2, next?.start ?? Infinity)
  // Match the look of the subtitle before it, so a list stays consistent.
  const like = [...existing].reverse().find((c) => c.start <= start) ?? existing[0]
  if (addCues([{ start, end, text: 'New subtitle' }]) === 0) {
    s.pushToast('There is no room for a subtitle here.', 'warning')
    return null
  }
  const created = subtitleClips(useEditor.getState().sequence).find((c) => Math.abs(c.start - start) < 1e-4)
  if (!created) return null
  if (like) {
    const { text: _t, wordTimes: _w, ...look } = like.props
    useEditor.getState().edit((seq) => ({ clips: seq.clips.map((c) => (c.id === created.id ? { ...c, props: { ...look, text: 'New subtitle' } } : c)) }), 'subtitle-style', true)
  }
  useEditor.getState().selectClip(created.id)
  return created.id
}

/** Changes a subtitle's start or end; neighbours are never overlapped. */
export function setCueTime(id: string, edge: 'start' | 'end', time: number): void {
  useEditor.getState().edit((seq) => {
    const list = subtitleClips(seq)
    const i = list.findIndex((c) => c.id === id)
    if (i < 0) return null
    const c = list[i]
    const min = minDuration(seq.fps)
    const t = Math.round(time * seq.fps) / seq.fps
    const sameTrack = list.filter((x) => x.trackId === c.trackId)
    const j = sameTrack.indexOf(c)
    const lo = j > 0 ? clipEnd(sameTrack[j - 1]) : 0
    const hi = sameTrack[j + 1]?.start ?? Infinity
    const start = edge === 'start' ? Math.min(Math.max(lo, t), clipEnd(c) - min) : c.start
    const end = edge === 'end' ? Math.max(Math.min(hi, t), c.start + min) : clipEnd(c)
    if (Math.abs(start - c.start) < 1e-6 && Math.abs(end - clipEnd(c)) < 1e-6) return null
    return { clips: seq.clips.map((x) => (x.id === id ? { ...x, start, duration: end - start } : x)) }
  })
}

/** Gives every subtitle the look of a caption template, keeping text and timing. */
export function restyleSubtitles(styleId: string): void {
  useEditor.getState().edit((seq) => {
    const ids = new Set(subtitleClips(seq).map((c) => c.id))
    if (ids.size === 0) return null
    const look = styleProps(seq, styleId)
    return {
      clips: seq.clips.map((c) => (ids.has(c.id) ? { ...c, keyframes: {}, props: { ...look, text: c.props.text, ...(c.props.wordTimes ? { wordTimes: c.props.wordTimes } : {}) } } : c))
    }
  })
}

/** Copies one subtitle's look to all the others. */
export function copyStyleToAll(id: string): void {
  useEditor.getState().edit((seq) => {
    const list = subtitleClips(seq)
    const src = list.find((c) => c.id === id)
    if (!src || list.length < 2) return null
    const { text: _t, wordTimes: _w, ...look } = src.props
    const ids = new Set(list.map((c) => c.id))
    return { clips: seq.clips.map((c) => (ids.has(c.id) ? { ...c, props: { ...look, text: c.props.text, ...(c.props.wordTimes ? { wordTimes: c.props.wordTimes } : {}) } } : c)) }
  })
}

/** Moves every subtitle by `delta` seconds (stops at the start of the timeline). */
export function shiftSubtitles(delta: number): void {
  useEditor.getState().edit((seq) => {
    const list = subtitleClips(seq)
    if (list.length === 0) return null
    const d = Math.max(-list[0].start, Math.round(delta * seq.fps) / seq.fps)
    if (d === 0) return null
    const ids = new Set(list.map((c) => c.id))
    return { clips: seq.clips.map((c) => (ids.has(c.id) ? { ...c, start: c.start + d } : c)) }
  })
}

export async function importSubtitleFile(file: File, replace: boolean): Promise<void> {
  const s = useEditor.getState()
  try {
    const n = addCues(parseSubtitles(await file.text()), { replace })
    if (n === 0) throw new Error('The existing subtitles leave no room for these')
    s.pushToast(`Imported ${n} subtitle${n === 1 ? '' : 's'} from "${file.name}".`, 'success')
  } catch (err) {
    s.pushToast(`"${file.name}" could not be imported. ${(err as Error).message}.`, 'warning')
  }
}

export const timelineCues = (seq: Sequence): Cue[] => subtitleClips(seq).map((c) => ({ start: c.start, end: clipEnd(c), text: getStr(c, 'text') }))

export async function exportSubtitles(format: 'srt' | 'vtt'): Promise<void> {
  const s = useEditor.getState()
  const cues = timelineCues(s.sequence)
  if (cues.length === 0) return s.pushToast('There are no subtitles to export.', 'warning')
  try {
    const r = await window.filmflora.saveText(format === 'srt' ? formatSrt(cues) : formatVtt(cues), s.projectName, format)
    if (r.saved) s.pushToast(`Subtitles saved to ${r.filePath}`, 'success')
  } catch (err) {
    s.pushToast(`Could not save the subtitles: ${(err as Error).message}`, 'warning')
  }
}
