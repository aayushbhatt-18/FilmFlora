import { SPEECH_LANGUAGES, type SubjectResult, type TranscribeOptions } from '@shared/ai'
import type { AspectRatioId, Clip, Keyframe, MediaAsset, Sequence } from '@shared/project'
import { findCuts, pickHighlights } from '@engine/ai/scenes'
import { reframePath, type CameraSpeed } from '@engine/ai/reframe'
import type { Span } from '@engine/audio/mix'
import { newId } from '@engine/ids'
import { simplifyPath } from '@engine/motion/path'
import { sourceTimeAt } from '@engine/playback'
import { getBool, getNum } from '@engine/properties'
import { localAt, sourceLength } from '@engine/speed'
import { cuesFromWords } from '@engine/subtitles'
import { clipEnd, sequenceDuration } from '@engine/timeline'
import { loadPeaks } from '@renderer/lib/media'
import { mixToFile } from '@renderer/lib/playback/mixdown'
import { resolutionFor } from '@renderer/lib/clips'
import { useEditor } from '@renderer/store/editorStore'
import { cutPauses } from './audio'
import { addCues } from './subtitles'
import { analyzeVideo, Canceled, ipcMessage, runTask } from './tasks'

/** The AI tools: captions, scene cuts, highlights, reframing and spoken text. */

const editor = () => useEditor.getState()
const assetOf = (c: Clip | undefined): MediaAsset | undefined => editor().media.find((m) => m.id === c?.mediaId)

/** Shows why a tool failed; a cancel needs no message. Returns undefined in both cases. */
async function guarded<T>(what: string, work: () => Promise<T>): Promise<T | undefined> {
  try {
    return await work()
  } catch (err) {
    if (!(err instanceof Canceled)) editor().pushToast(`${what} ${ipcMessage(err).replace(/\.?$/, '.')}`, 'warning')
    return undefined
  }
}

// ------------------------------------------------------------ captions

export interface CaptionOptions extends TranscribeOptions {
  /** A clip id, or null for everything that can be heard. */
  clipId: string | null
  maxChars: number
  replace: boolean
  styleId: string
}

/** The selected clip with sound (the linked audio of a selected video counts). */
export function heardClip(): Clip | undefined {
  const s = editor()
  const sel = s.sequence.clips.filter((c) => s.selectedClipIds.includes(c.id))
  const all = [...sel, ...s.sequence.clips.filter((c) => sel.some((x) => x.linkedId === c.id))]
  return all.find((c) => c.kind === 'audio' && assetOf(c)?.audio)
}

/** Listens to the timeline (or one clip) and adds what is said as subtitles. */
export async function autoCaptions(o: CaptionOptions): Promise<boolean> {
  const s = editor()
  const clip = o.clipId ? s.sequence.clips.find((c) => c.id === o.clipId) : undefined
  const from = clip ? clip.start : 0
  const to = clip ? clipEnd(clip) : sequenceDuration(s.sequence)
  // Only the chosen clip, at its place on the timeline, whatever is muted around it.
  const seq: Sequence = clip ? { ...s.sequence, clips: [clip], tracks: s.sequence.tracks.map((t) => ({ ...t, muted: false, solo: false })) } : s.sequence
  const done = await guarded('The captions could not be made.', () =>
    runTask('Preparing the sound', async (t) => {
      const mix = await mixToFile({ seq, media: s.media, from, to, signal: t.signal, onProgress: (p) => t.progress(p * 0.1) })
      if (!mix) throw new Error('There is no sound to listen to')
      t.label('Writing captions')
      t.progress(null)
      t.signal.addEventListener('abort', () => void window.filmflora.ai.cancel(t.id))
      return window.filmflora.ai.transcribe(mix, { model: o.model, language: o.language, translate: o.translate }, t.id)
    })
  )
  if (!done) return false
  if (done.words.length === 0) {
    editor().pushToast('No speech was found.', 'warning')
    return false
  }
  const n = addCues(cuesFromWords(done.words, { maxChars: o.maxChars }), { replace: o.replace, offset: from, styleId: o.styleId })
  if (n === 0) {
    editor().pushToast('The existing subtitles leave no room for the captions. Turn on "Replace" and try again.', 'warning')
    return false
  }
  const language = SPEECH_LANGUAGES.find(([c]) => c === done.language)?.[1]
  editor().setLibraryTab('subtitles')
  editor().pushToast(`Added ${n} caption${n === 1 ? '' : 's'}${o.language === 'auto' && language ? ` (${language})` : ''}.`, 'success')
  return true
}

// ------------------------------------------------------------ scenes

export interface Footage {
  fps: number
  /** Source time of the first measured frame. */
  from: number
  data: Float32Array
}

const measured = new Map<string, Footage>()

/** Measures how the picture changes over a clip's part of its file (kept, so moving a slider costs nothing). */
export async function measureFootage(clip: Clip, asset: MediaAsset): Promise<Footage> {
  const from = Math.max(0, clip.sourceIn)
  const to = Math.min(asset.duration, clip.sourceIn + sourceLength(clip))
  const key = `${asset.id}|${from.toFixed(3)}|${to.toFixed(3)}`
  let f = measured.get(key)
  if (!f) {
    const r = await analyzeVideo('Looking at the scenes', asset.id, { kind: 'scenes', from, to })
    f = { fps: r.fps, from: r.first / r.fps, data: r.data }
    if (measured.size > 30) measured.clear()
    measured.set(key, f)
  }
  return f
}

/** Source times of the cuts in measured footage. */
export const cutTimes = (f: Footage, sensitivity: number): number[] => findCuts(f.data, f.fps, sensitivity).map((i) => f.from + i / f.fps)

/** Timeline times at which a clip's footage cuts. */
export const cutsOnTimeline = (clip: Clip, f: Footage, sensitivity: number): number[] =>
  cutTimes(f, sensitivity)
    .map((t) => clip.start + localAt(clip, t))
    .filter((t) => t > clip.start + 1e-3 && t < clipEnd(clip) - 1e-3)
    .sort((a, b) => a - b)

/** The selected imported video clip, or the one at the playhead, or the first one. */
export function footageClip(): Clip | undefined {
  const s = editor()
  const usable = s.sequence.clips.filter((c) => c.kind === 'video' && !!assetOf(c)?.url)
  return usable.find((c) => s.selectedClipIds.includes(c.id)) ?? usable.find((c) => s.playhead >= c.start && s.playhead < clipEnd(c)) ?? usable[0]
}

/** Splits a clip at its cuts. Returns the number of scenes. */
export function splitAtCuts(clip: Clip, cuts: readonly number[]): number {
  const edges = [clip.start, ...cuts, clipEnd(clip)]
  cutPauses(clip.id, edges.slice(1).map((end, i) => ({ start: edges[i], end })), false)
  return edges.length - 1
}

// ------------------------------------------------------------ highlights

/** The liveliest parts of a clip as timeline spans, about `seconds` long together. */
export async function findHighlights(clip: Clip, asset: MediaAsset, seconds: number): Promise<Span[]> {
  const f = await measureFootage(clip, asset)
  const w = asset.waveform
  const peaks = w ? await loadPeaks(w.url).catch(() => null) : null
  const loud = (a: number, b: number) => {
    const i = Math.floor((f.from + a) * w!.peaksPerSecond)
    const j = Math.max(i + 1, Math.floor((f.from + b) * w!.peaksPerSecond))
    let sum = 0
    for (let k = i; k < j; k++) sum += peaks![k] ?? 0
    return sum / (j - i)
  }
  // The length is meant as seen on the timeline.
  const moments = pickHighlights({ data: f.data, fps: f.fps, cuts: findCuts(f.data, f.fps, 50), loud: peaks ? loud : undefined, target: seconds * clip.speed })
  return moments
    .map((m) => [clip.start + localAt(clip, f.from + m.from), clip.start + localAt(clip, f.from + m.to)])
    .map(([a, b]) => ({ start: Math.max(clip.start, Math.min(a, b)), end: Math.min(clipEnd(clip), Math.max(a, b)) }))
    .sort((a, b) => a.start - b.start)
}

export const keepHighlights = (clip: Clip, spans: readonly Span[]): number => cutPauses(clip.id, spans, true)

// ------------------------------------------------------------ auto reframe

const subjectCache = new Map<string, SubjectResult>()
async function subjectsOf(clip: Clip, asset: MediaAsset): Promise<SubjectResult> {
  const from = clip.sourceIn
  const to = Math.min(asset.duration, clip.sourceIn + sourceLength(clip))
  const key = `${asset.id}|${from.toFixed(2)}|${to.toFixed(2)}`
  let r = subjectCache.get(key)
  if (!r) {
    r = await runTask(`Finding the subject in "${clip.name}"`, (t) => {
      t.signal.addEventListener('abort', () => void window.filmflora.ai.cancel(t.id))
      return window.filmflora.ai.subjects(asset.id, from, to, t.id)
    })
    subjectCache.set(key, r)
  }
  return r
}

const cropped = (c: Clip) => (['cropL', 'cropT', 'cropR', 'cropB'] as const).some((k) => getNum(c, k) > 0 || c.keyframes[k]?.length)

interface Camera {
  scale: number
  posX: number | Keyframe[]
  posY: number | Keyframe[]
}

/** Scale and movement that make a clip fill a frame of W × H with its subject in view. `cuts` are source times. */
function cameraFor(clip: Clip, asset: MediaAsset, subjects: SubjectResult, cuts: number[], W: number, H: number, speed: CameraSpeed, fps: number): Camera {
  const aw = asset.width ?? 16
  const ah = asset.height ?? 9
  const fit = Math.min(W / aw, H / ah)
  const cover = Math.max(W / aw, H / ah)
  // Size of the picture in the frame when it just covers it.
  const [pw, ph] = [aw * cover, ah * cover]
  const flipX = getBool(clip, 'flipH') ? -1 : 1
  const flipY = getBool(clip, 'flipV') ? -1 : 1
  const at = (p: { x: number; y: number }) => [(0.5 - p.x) * pw * flipX, (0.5 - p.y) * ph * flipY]
  const ends = [sourceTimeAt(clip, 0), sourceTimeAt(clip, clip.duration)]
  const lo = Math.min(...ends)
  const hi = Math.max(...ends)
  const inner = cuts.filter((c) => c > lo && c < hi)
  const shots = reframePath(subjects, inner, W / pw, H / ph, speed)
  const keys: { t: number; v: number[] }[] = []
  shots.forEach((pts, i) => {
    // A shot lasts from its cut to the next one; the camera holds its first and last position there.
    const first = pts[0]
    const last = pts[pts.length - 1]
    const start = i === 0 ? lo : Math.max(...inner.filter((c) => c <= first.t + 1e-6))
    const end = shots[i + 1] ? Math.max(...inner.filter((c) => c <= shots[i + 1][0].t + 1e-6)) : hi
    const row = [{ ...first, t: start }, ...pts.filter((p) => p.t > start + 0.02 && p.t < end - 0.02), { ...last, t: Math.max(start, end) }]
    const local = row.map((p) => localAt(clip, p.t))
    // Reversed clips run through the shot backwards.
    const back = local[0] > local[local.length - 1]
    const values = (back ? [...row].reverse() : row).map(at)
    const times = back ? [...local].reverse() : local
    for (const k of simplifyPath(times, values, [5, 5])) {
      // One frame apart at a cut, so the picture jumps there instead of sliding.
      const edge = k === times.length - 1 && times[k] < clip.duration - 1 / fps ? 1 / fps : 0
      keys.push({ t: Math.max(0, times[k] - edge), v: values[k] })
    }
  })
  keys.sort((a, b) => a.t - b.t)
  const line = (k: 0 | 1): number | Keyframe[] => {
    const v = keys.map((x) => x.v[k])
    if (Math.max(...v) - Math.min(...v) < 1) return Math.round(v[0])
    return keys.map((x) => ({ id: newId('kf'), t: x.t, v: Number(x.v[k].toFixed(2)), easing: 'linear' as const }))
  }
  return { scale: (cover / fit) * 100, posX: line(0), posY: line(1) }
}

/** Changes the project's shape and moves a virtual camera over every video so its subject stays in view. */
export async function autoReframe(aspect: AspectRatioId, speed: CameraSpeed): Promise<boolean> {
  const s = editor()
  const res = resolutionFor(aspect)
  const locked = new Set(s.sequence.tracks.filter((t) => t.locked).map((t) => t.id))
  // Pictures placed small on purpose (picture in picture) and cropped ones keep their place.
  const full = s.sequence.clips.filter((c) => (c.kind === 'video' || c.kind === 'image') && !locked.has(c.trackId) && getNum(c, 'scale') >= 90 && !cropped(c))
  const cams = new Map<string, Camera>()
  const ok = await guarded('The video could not be reframed.', async () => {
    for (const c of full) {
      const asset = assetOf(c)
      if (!asset?.width || !asset.height) continue
      if (c.kind === 'video' && asset.url) {
        const cuts = cutTimes(await measureFootage(c, asset), 50)
        cams.set(c.id, cameraFor(c, asset, await subjectsOf(c, asset), cuts, res.width, res.height, speed, s.sequence.fps))
      } else {
        const cover = Math.max(res.width / asset.width, res.height / asset.height) / Math.min(res.width / asset.width, res.height / asset.height)
        cams.set(c.id, { scale: cover * 100, posX: 0, posY: 0 })
      }
    }
    return true
  })
  if (!ok) return false
  editor().edit((seq) => ({
    aspect,
    resolution: res,
    clips: seq.clips.map((c) => {
      const cam = cams.get(c.id)
      if (!cam) return c
      const { posX: _x, posY: _y, scale: _s, ...keyframes } = c.keyframes
      const props = { ...c.props, scale: Math.round(cam.scale * 100) / 100, posX: 0, posY: 0 } as Clip['props']
      for (const k of ['posX', 'posY'] as const) {
        const v = cam[k]
        if (typeof v === 'number') props[k] = v
        else keyframes[k] = v
      }
      return { ...c, props, keyframes }
    })
  }))
  editor().pushToast(`Reframed ${cams.size} clip${cams.size === 1 ? '' : 's'} to ${aspect}.`, 'success')
  return true
}

// ------------------------------------------------------------ text to speech

/** Speaks text and puts the sound on the timeline at the playhead. */
export async function speakText(text: string, voice: string, rate: number): Promise<boolean> {
  const { playhead: at, session } = editor()
  const ok = await guarded('The text could not be spoken.', async () => {
    const path = await runTask('Speaking', () => window.filmflora.ai.speak(text, voice, rate))
    const added = await editor().importMedia([path], { place: { time: at }, quiet: true, session })
    if (added.length === 0) throw new Error('The sound could not be added')
    return true
  })
  if (ok) editor().pushToast('The spoken text was added to the timeline.', 'success')
  return !!ok
}
