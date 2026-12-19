import { create } from 'zustand'
import type { Clip, MediaAsset, Sequence, Track } from '@shared/project'
import { soundSpans, type BeatResult, type SilenceOptions } from '@engine/audio/analysis'
import { alignToBeats, cutToSpans, touchingRun } from '@engine/audio/cuts'
import type { Span } from '@engine/audio/mix'
import { newId } from '@engine/ids'
import { sourceTimeAt } from '@engine/playback'
import { localAt, windowOf } from '@engine/speed'
import { snapToFrame } from '@engine/timecode'
import { clipEnd, minDuration } from '@engine/timeline'
import { useEditor, type PlaceOptions } from '@renderer/store/editorStore'
import { loadPeaks } from '@renderer/lib/media'
import type { LibraryItem } from '@renderer/lib/library'
import type { AudioJob, AudioJobResult } from '@renderer/workers/audio.worker'

/** Audio editing features: the mixer's edits, beats, pauses, stretching and the sound library. */

const editor = () => useEditor.getState()

function runJob<T>(job: AudioJob): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../workers/audio.worker.ts', import.meta.url), { type: 'module' })
    const done = () => worker.terminate()
    worker.onmessage = (e: MessageEvent<AudioJobResult>) => {
      done()
      if (e.data.ok) resolve(e.data.result as T)
      else reject(new Error(e.data.error))
    }
    worker.onerror = (e) => {
      done()
      reject(new Error(e.message || 'The audio worker failed to start'))
    }
    worker.postMessage(job)
  })
}

// ------------------------------------------------------------ mixer

export function setTrackMix(trackId: string, patch: Partial<Pick<Track, 'volume' | 'pan' | 'solo'>>): void {
  editor().edit((seq) => ({ tracks: seq.tracks.map((t) => (t.id === trackId ? { ...t, ...patch } : t)) }), `mix:${trackId}:${Object.keys(patch).join()}`)
}

export function setMasterVolume(masterVolume: number): void {
  editor().edit(() => ({ masterVolume }), 'mix:master')
}

// ------------------------------------------------------------ choosing a clip

const assetOf = (clip: Clip | undefined): MediaAsset | undefined => editor().media.find((m) => m.id === clip?.mediaId)

/** The clip an audio tool works on: the selected one with sound, or the longest audio clip. */
export function soundClip(): Clip | undefined {
  const s = editor()
  const withSound = s.sequence.clips.filter((c) => assetOf(c)?.audio)
  const picked = withSound.filter((c) => s.selectedClipIds.includes(c.id))
  return picked.find((c) => c.kind === 'audio') ?? picked[0] ?? withSound.filter((c) => c.kind === 'audio').sort((a, b) => b.duration - a.duration)[0]
}

// ------------------------------------------------------------ beats

const beatCache = new Map<string, Promise<BeatResult>>()

/** Beats of a clip's file, in source seconds (found once per file). */
export function beatsOf(clip: Clip): Promise<BeatResult> {
  const asset = assetOf(clip)
  if (!asset?.audio) return Promise.reject(new Error('This clip has no sound yet'))
  const { url, channels, frames, sampleRate } = asset.audio
  let p = beatCache.get(url)
  if (!p) {
    p = runJob<BeatResult>({ type: 'beats', url, channels, frames, rate: sampleRate })
    beatCache.set(url, p)
    p.catch(() => beatCache.delete(url))
  }
  return p
}

/** Source seconds → timeline seconds for the part of the file the clip plays. */
export function toTimeline(clip: Clip, times: readonly number[]): number[] {
  const a = sourceTimeAt(clip, 0)
  const b = sourceTimeAt(clip, clip.duration)
  return times
    .filter((t) => t >= Math.min(a, b) && t <= Math.max(a, b))
    .map((t) => clip.start + localAt(clip, t))
    .sort((x, y) => x - y)
}

export const everyNth = (beats: readonly number[], n: number): number[] => beats.filter((_, i) => i % n === 0)

/** Replaces the beat markers on the timeline. */
export function markBeats(times: readonly number[]): void {
  editor().edit((seq) => {
    const seen = new Set<number>()
    const beats = times.map((t) => snapToFrame(t, seq.fps)).filter((t) => !seen.has(t) && !!seen.add(t))
    return {
      markers: [...seq.markers.filter((m) => !m.beat), ...beats.map((time, i) => ({ id: newId('mk'), time, label: `Beat ${i + 1}`, color: '#37C8C3', beat: true }))].sort((a, b) => a.time - b.time)
    }
  })
}
export const clearBeats = (): void => editor().edit((seq) => (seq.markers.some((m) => m.beat) ? { markers: seq.markers.filter((m) => !m.beat) } : null))

/** The run of clips beat sync would re-time: around the selected visual clip, else on the lowest track with two or more. */
export function syncTarget(seq: Sequence, selected: readonly string[]): Clip[] {
  const visual = (c: Clip) => c.kind === 'video' || c.kind === 'image'
  const unlocked = new Set(seq.tracks.filter((t) => !t.locked).map((t) => t.id))
  const own = seq.clips.find((c) => selected.includes(c.id) && visual(c) && unlocked.has(c.trackId))
  if (own) return touchingRun(seq.clips, own.id)
  for (const t of [...seq.tracks].reverse()) {
    if (t.kind !== 'video' || t.locked || t.hidden) continue
    const first = seq.clips.filter((c) => c.trackId === t.id && visual(c)).sort((a, b) => a.start - b.start)[0]
    const run = first ? touchingRun(seq.clips, first.id) : []
    if (run.length > 1) return run
  }
  return []
}

/** Moves the cuts of `run` onto beats. Returns how many cuts were placed on a beat. */
export function syncToBeats(run: readonly Clip[], beats: readonly number[]): number {
  const media = new Map(editor().media.map((m) => [m.id, m]))
  let synced = 0
  editor().edit((seq) => {
    const snapped = beats.map((b) => snapToFrame(b, seq.fps))
    const room = (c: Clip) => {
      const asset = c.mediaId ? media.get(c.mediaId) : undefined
      if (c.kind !== 'video' || !asset) return Infinity
      return localAt(c, c.reversed ? 0 : asset.duration)
    }
    const plan = alignToBeats(run, snapped, room, Math.max(0.2, minDuration(seq.fps)))
    const last = run[run.length - 1]
    const next = plan[plan.length - 1]
    if (!last || !next) return null
    synced = plan.filter((p) => snapped.some((b) => Math.abs(b - p.start - p.duration) < 1e-4)).length
    const byId = new Map(plan.map((p) => [p.id, p]))
    // Linked sound follows its picture.
    for (const c of run) if (c.linkedId) byId.set(c.linkedId, { ...byId.get(c.id)!, id: c.linkedId })
    const shift = next.start + next.duration - clipEnd(last)
    const tracks = new Set(seq.clips.filter((c) => byId.has(c.id)).map((c) => c.trackId))
    return {
      clips: seq.clips.map((c) => {
        const p = byId.get(c.id)
        if (p) {
          return {
            ...c,
            ...windowOf(c, 0, p.duration),
            start: p.start,
            transitionIn: c.transitionIn && { ...c.transitionIn, duration: Math.min(c.transitionIn.duration, p.duration / 2) }
          }
        }
        return tracks.has(c.trackId) && c.start >= clipEnd(last) - 1e-6 ? { ...c, start: c.start + shift } : c
      })
    }
  })
  return synced
}

// ------------------------------------------------------------ silence

/** Where the clip contains sound, in timeline seconds. */
export async function spokenSpans(clip: Clip, o: SilenceOptions): Promise<Span[]> {
  const w = assetOf(clip)?.waveform
  if (!w) throw new Error('This clip has no waveform yet')
  const peaks = await loadPeaks(w.url)
  const a = sourceTimeAt(clip, 0)
  const b = sourceTimeAt(clip, clip.duration)
  const at = (t: number) => clip.start + localAt(clip, t)
  return soundSpans(peaks, w.peaksPerSecond, Math.min(a, b), Math.max(a, b), { ...o, minSilence: o.minSilence * clip.speed, padding: o.padding * clip.speed })
    .map((s) => ({ start: Math.min(at(s.start), at(s.end)), end: Math.max(at(s.start), at(s.end)) }))
    .sort((x, y) => x.start - y.start)
}

/** Cuts the clip at its pauses, removing them when `remove`. Returns the seconds removed. */
export function cutPauses(clipId: string, spans: readonly Span[], remove: boolean): number {
  let removed = 0
  let pieces: string[] = []
  editor().edit((seq) => {
    const unlocked = new Set(seq.tracks.filter((t) => !t.locked).map((t) => t.id))
    const r = cutToSpans(seq.clips, clipId, spans, { fps: seq.fps, unlocked, newId: () => newId('clip'), remove })
    if (r.pieces.length === 0) return null
    removed = r.removed
    pieces = r.pieces
    return { clips: r.clips }
  })
  if (pieces.length) editor().selectClips(pieces)
  return removed
}

// ------------------------------------------------------------ stretch

/** End of the last picture on the timeline. */
export const pictureEnd = (seq: Sequence): number => seq.clips.filter((c) => c.kind !== 'audio').reduce((m, c) => Math.max(m, clipEnd(c)), 0)

/** Speeds a clip up or slows it down so it ends at `end`, keeping its pitch. */
export function stretchTo(clipId: string, end: number): void {
  const s = editor()
  const c = s.sequence.clips.find((x) => x.id === clipId)
  if (!c || end <= c.start) return
  const speed = (c.duration * c.speed) / (end - c.start)
  if (speed < 0.25 || speed > 4) {
    s.pushToast('The difference in length is too big to stretch (the limit is ¼× to 4×). Trim the clip first.', 'warning')
    return
  }
  s.setClipSpeed(clipId, speed)
}

// ------------------------------------------------------------ sound library

interface SoundState {
  /** Sounds being made right now. */
  making: string[]
  playing: string | null
}
export const useSounds = create<SoundState>()(() => ({ making: [], playing: null }))

const sounds = new Map<string, Promise<ArrayBuffer>>()
function makeSound(item: LibraryItem): Promise<ArrayBuffer> {
  let p = sounds.get(item.name)
  if (!p) {
    useSounds.setState((s) => ({ making: [...s.making, item.name] }))
    p = runJob<ArrayBuffer>({ type: 'synth', name: item.name, category: item.category, seconds: item.duration ?? 2 })
    sounds.set(item.name, p)
    p.catch(() => sounds.delete(item.name)).finally(() => useSounds.setState((s) => ({ making: s.making.filter((n) => n !== item.name) })))
    // Keep only a few in memory: a two-minute song is about 24 MB.
    if (sounds.size > 4) sounds.delete(sounds.keys().next().value!)
  }
  return p
}

/** Puts a library sound on the timeline (and in the project's media). */
export async function placeSound(item: LibraryItem, opts?: PlaceOptions): Promise<void> {
  const s = editor()
  // Keep the spot the user chose even if they move on while the sound is made.
  const time = opts?.time ?? s.playhead
  try {
    const api = window.filmflora.library
    const path = (await api.findSound(item.name)) ?? (await api.saveSound(item.name, await makeSound(item)))
    await s.importMedia([path], { folder: 'Sound Library', place: { ...opts, time }, quiet: true, session: s.session })
  } catch (err) {
    s.pushToast(`"${item.name}" could not be added: ${(err as Error).message}`, 'warning')
  }
}

let player: HTMLAudioElement | null = null

/** Plays or stops a library sound in the library. */
export async function auditionSound(item: LibraryItem): Promise<void> {
  const was = useSounds.getState().playing
  player?.pause()
  if (player) URL.revokeObjectURL(player.src)
  player = null
  useSounds.setState({ playing: null })
  if (was === item.name) return
  useSounds.setState({ playing: item.name })
  try {
    const wav = await makeSound(item)
    if (useSounds.getState().playing !== item.name) return
    player = new Audio(URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })))
    player.volume = editor().volume
    player.onended = () => useSounds.setState({ playing: null })
    await player.play()
  } catch (err) {
    useSounds.setState({ playing: null })
    editor().pushToast(`"${item.name}" could not be played: ${(err as Error).message}`, 'warning')
  }
}
