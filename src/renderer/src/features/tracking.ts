import type { Clip, Keyframe, MediaAsset, MotionTrack, PropValue, Sequence } from '@shared/project'
import { newId } from '@engine/ids'
import { lensWarp } from '@engine/picture'
import { getNum, type PropKey } from '@engine/properties'
import { evaluateClip } from '@engine/keyframes'
import { sourceTimeAt } from '@engine/playback'
import { sourceLength } from '@engine/speed'
import { clipEnd, findFreeStart } from '@engine/timeline'
import { simplifyPath } from '@engine/motion/path'
import { animatedClip, clipGeometry, setMediaLibrary } from '@renderer/components/preview/layers'
import { stabilizationAt } from '@renderer/lib/playback/stabilizer'
import { makeTrack } from '@renderer/lib/clips'
import { useEditor } from '@renderer/store/editorStore'
import { analyzeVideo, Canceled, ipcMessage } from './tasks'

/** Motion tracking: follow an object in a clip and pin other clips, or a blur, to it. */

const editor = () => useEditor.getState()
const assetOf = (c: Clip | undefined): MediaAsset | undefined => editor().media.find((m) => m.id === c?.mediaId)

/** Opens the box the user puts around the object. */
export function startTracking(clipId: string): void {
  const s = editor()
  const c = s.sequence.clips.find((x) => x.id === clipId)
  if (!c) return
  if (!assetOf(c)?.url || c.kind !== 'video') {
    s.pushToast('Tracking works on imported video clips.', 'warning')
    return
  }
  if (s.playhead < c.start || s.playhead >= clipEnd(c)) s.seek(c.start)
  useEditor.setState({ playing: false, cropClipId: null, playerTool: { kind: 'track', clipId, box: { x: 0.4, y: 0.35, w: 0.2, h: 0.3 } } })
}

/** Follows the box through the whole clip, both ways from the playhead. */
export async function runTracking(): Promise<void> {
  const s = editor()
  const tool = s.playerTool
  if (tool?.kind !== 'track') return
  const c = s.sequence.clips.find((x) => x.id === tool.clipId)
  const asset = assetOf(c)
  if (!c || !asset) return
  useEditor.setState({ playerTool: null })
  const at = sourceTimeAt(c, s.playhead - c.start)
  // The box was drawn on the picture as shown; find where that is in the file's own picture.
  const p = inSource(c, asset, at, tool.box.x + tool.box.w / 2, tool.box.y + tool.box.h / 2)
  const w = tool.box.w / p.zoom
  const h = tool.box.h / p.zoom
  const box = { x: p.x - w / 2, y: p.y - h / 2, w, h }
  const from = c.sourceIn
  const to = Math.max(at, Math.min(asset.duration, c.sourceIn + sourceLength(c)))
  try {
    const r = await analyzeVideo('Tracking', asset.id, { kind: 'track', from: Math.min(from, at), at, to, box })
    const round = (v: number) => Number(v.toFixed(5))
    const track: MotionTrack = { fps: r.fps, first: r.first, w: box.w, h: box.h, data: Array.from(r.data, round) }
    editor().edit((seq) => (seq.clips.some((x) => x.id === c.id) ? { clips: seq.clips.map((x) => (x.id === c.id ? { ...x, track } : x)) } : null))
    const weak = r.data.filter((_, i) => i % 5 === 4 && r.data[i] < 0.6).length / (r.data.length / 5)
    if (weak > 0.15) editor().pushToast('The object was hard to follow in parts of the clip. A tighter box around a detailed area helps.', 'warning')
    else editor().pushToast('Tracking finished. Choose what should follow the object.', 'success')
  } catch (err) {
    if (!(err instanceof Canceled)) editor().pushToast(`Tracking failed: ${ipcMessage(err)}`, 'warning')
  }
}

export function clearTracking(clipId: string): void {
  editor().edit((seq) => ({ clips: seq.clips.map((c) => (c.id === clipId ? { ...c, track: undefined } : c)) }))
}

interface Spot {
  x: number
  y: number
  scale: number
  rot: number
}

/** The tracked object at a source time, as it appears in the source picture (fractions). */
export function trackSample(t: MotionTrack, time: number): Spot {
  const n = t.data.length / 5
  const f = Math.min(n - 1, Math.max(0, time * t.fps - t.first))
  const i = Math.floor(f)
  const j = Math.min(n - 1, i + 1)
  const k = f - i
  const at = (c: number) => t.data[i * 5 + c] * (1 - k) + t.data[j * 5 + c] * k
  return { x: at(0), y: at(1), scale: at(2), rot: at(3) }
}

/** Where a point of the source picture is after lens correction and stabilization (fractions of the shown picture). */
function throughPrep(clip: Clip, asset: MediaAsset, time: number, p: Spot): Spot {
  const aspect = (asset.width ?? 16) / (asset.height ?? 9)
  let x = (p.x - 0.5) * aspect
  let y = p.y - 0.5
  const lens = lensWarp(clip)
  if (lens) {
    // Invert r·(1 + k1·r² + k2·r⁴) by fixed-point steps.
    const R2 = (aspect * aspect + 1) / 4
    let [ux, uy] = [x, y]
    for (let i = 0; i < 12; i++) {
      const r2 = (ux * ux + uy * uy) / R2
      const k = 1 + lens[0] * r2 + lens[1] * r2 * r2
      ux = x / k
      uy = y / k
    }
    x = ux
    y = uy
  }
  let { scale, rot } = p
  const st = stabilizationAt(clip, asset, time)
  if (st) {
    const k = st.zoom / st.scale
    const [a, b] = [x - st.dx, y - st.dy]
    const cos = Math.cos(-st.rot) * k
    const sin = Math.sin(-st.rot) * k
    x = a * cos - b * sin
    y = a * sin + b * cos
    scale *= k
    rot -= st.rot
  }
  return { x: x / aspect + 0.5, y: y + 0.5, scale, rot }
}

/** The point of the file's picture that is shown at (x, y), before lens correction and stabilization; `zoom` is how much those enlarge it. */
function inSource(clip: Clip, asset: MediaAsset, time: number, x: number, y: number): { x: number; y: number; zoom: number } {
  let p: Spot = { x, y, scale: 1, rot: 0 }
  let q = throughPrep(clip, asset, time, p)
  for (let i = 0; i < 12; i++) {
    p = { ...p, x: p.x + (x - q.x) / q.scale, y: p.y + (y - q.y) / q.scale }
    q = throughPrep(clip, asset, time, p)
  }
  return { x: p.x, y: p.y, zoom: q.scale }
}

/** The object in the clip's own (shown) picture at timeline time `t`. */
export function spotInClip(clip: Clip, asset: MediaAsset, t: number): Spot {
  const time = sourceTimeAt(clip, t - clip.start)
  return throughPrep(clip, asset, time, trackSample(clip.track!, time))
}

/** The object in the frame (sequence pixels from the centre) at timeline time `t`. */
export function spotInFrame(clip: Clip, asset: MediaAsset, seq: Sequence, t: number): Spot & { w: number; h: number } {
  const p = spotInClip(clip, asset, t)
  const g = clipGeometry(animatedClip(clip, seq, t), seq, true)
  const lx = (p.x - 0.5) * g.w * g.scaleX
  const ly = (p.y - 0.5) * g.h * g.scaleY
  const cos = Math.cos(g.rotation)
  const sin = Math.sin(g.rotation)
  return {
    x: g.cx + lx * cos - ly * sin,
    y: g.cy + lx * sin + ly * cos,
    scale: p.scale * Math.abs(g.scaleX),
    rot: p.rot + g.rotation,
    w: clip.track!.w * g.w * Math.abs(g.scaleX) * p.scale,
    h: clip.track!.h * g.h * Math.abs(g.scaleY) * p.scale
  }
}

const toKeyframes = (times: number[], values: number[][], keys: string[], tolerance: number[]): Record<string, Keyframe[]> => {
  const keep = simplifyPath(times, values, tolerance)
  return Object.fromEntries(keys.map((key, k) => [key, keep.map((i) => ({ id: newId('kf'), t: times[i], v: Number(values[i][k].toFixed(3)), easing: 'linear' as const }))]))
}

/** Frame times (timeline) shared by two clips. */
function commonTimes(seq: Sequence, a: Clip, b: Clip): number[] {
  const from = Math.max(a.start, b.start)
  const to = Math.min(clipEnd(a), clipEnd(b))
  const out: number[] = []
  for (let f = Math.ceil(from * seq.fps - 1e-6); f / seq.fps < to - 1e-6; f++) out.push(f / seq.fps)
  return out
}

export interface AttachOptions {
  scale: boolean
  rotation: boolean
  /** Put the clip on the object; otherwise it keeps its current distance. */
  center: boolean
}

/** Makes `targetId` (a title, sticker or overlay) follow the tracked object of `clipId`. */
export function attachToTrack(clipId: string, targetId: string, o: AttachOptions): void {
  const s = editor()
  const clip = s.sequence.clips.find((c) => c.id === clipId)
  const target = s.sequence.clips.find((c) => c.id === targetId)
  const asset = assetOf(clip)
  if (!clip?.track || !target || !asset) return
  setMediaLibrary(s.media)
  const times = commonTimes(s.sequence, clip, target)
  if (times.length === 0) {
    s.pushToast('The two clips are never on screen at the same time.', 'warning')
    return
  }
  const { width: W, height: H } = s.sequence.resolution
  // The moment the current placement refers to: the playhead, or the first shared frame.
  const ref = s.playhead >= times[0] && s.playhead <= times[times.length - 1] ? s.playhead : times[0]
  const now = evaluateClip(target, ref - target.start)
  const p0 = spotInFrame(clip, asset, s.sequence, ref)
  const offX = o.center ? 0 : W / 2 + getNum(now, 'posX') - p0.x
  const offY = o.center ? 0 : H / 2 + getNum(now, 'posY') - p0.y
  const scale0 = getNum(now, 'scale')
  const rot0 = getNum(now, 'rotation')
  const keys: PropKey[] = ['posX', 'posY', ...(o.scale ? (['scale'] as const) : []), ...(o.rotation ? (['rotation'] as const) : [])]
  const rows = times.map((t) => {
    const p = spotInFrame(clip, asset, s.sequence, t)
    const k = o.scale ? p.scale / p0.scale : 1
    const a = o.rotation ? p.rot - p0.rot : 0
    const dx = (offX * Math.cos(a) - offY * Math.sin(a)) * k
    const dy = (offX * Math.sin(a) + offY * Math.cos(a)) * k
    return [p.x + dx - W / 2, p.y + dy - H / 2, ...(o.scale ? [Math.min(500, scale0 * k)] : []), ...(o.rotation ? [rot0 + (a * 180) / Math.PI] : [])]
  })
  const kfs = toKeyframes(times.map((t) => t - target.start), rows, keys, [0.6, 0.6, ...(o.scale ? [0.4] : []), ...(o.rotation ? [0.2] : [])])
  s.edit((seq) => ({ clips: seq.clips.map((c) => (c.id === targetId ? { ...c, keyframes: { ...c.keyframes, ...kfs } } : c)) }))
  s.pushToast(`"${target.name}" now follows the object.`, 'success')
}

/** Hides the tracked object: a copy of the clip on a new layer, blurred or pixelated inside a moving mask. */
export function hideTracked(clipId: string, how: 'blur' | 'mosaic'): void {
  const s = editor()
  const clip = s.sequence.clips.find((c) => c.id === clipId)
  const asset = assetOf(clip)
  if (!clip?.track || !asset) return
  setMediaLibrary(s.media)
  const times = commonTimes(s.sequence, clip, clip)
  const rows = times.map((t) => {
    const p = spotInClip(clip, asset, t)
    // A tilted object needs a larger upright mask only by its turn: the mask turns with it.
    return [(p.x - 0.5) * 100, (p.y - 0.5) * 100, Math.min(300, clip.track!.w * p.scale * 140), Math.min(300, clip.track!.h * p.scale * 140), (p.rot * 180) / Math.PI]
  })
  const kfs = toKeyframes(times.map((t) => t - clip.start), rows, ['maskX', 'maskY', 'maskW', 'maskH', 'maskRot'], [0.06, 0.06, 0.3, 0.3, 0.3])
  const effect = how === 'blur' ? { presetId: 'gaussian-haze', name: 'Gaussian Haze', category: 'effect' as const } : { presetId: 'pixelate', name: 'Pixelate', category: 'effect' as const }
  const id = newId('clip')
  const g = clipGeometry(clip, s.sequence, true)
  s.edit((seq) => {
    const below = seq.tracks.findIndex((t) => t.id === clip.trackId)
    let tracks = seq.tracks
    const above = tracks.slice(0, below).reverse().find((t) => t.kind === 'video' && !t.locked && Math.abs(findFreeStart(seq.clips, t.id, clip.start, clip.duration) - clip.start) < 1e-6)
    let trackId = above?.id
    if (!trackId) {
      const t = makeTrack('video', tracks.filter((x) => x.kind === 'video').length + 1)
      trackId = t.id
      // Directly above the clip, below anything that covers it already.
      tracks = [...tracks.slice(0, below), t, ...tracks.slice(below)]
    }
    // Coarse enough that nothing inside can be recognised: a sixth of the object's size.
    const size = Math.min(clip.track!.w * g.w, clip.track!.h * g.h) * Math.abs(g.scaleX)
    const strength: Record<string, PropValue> = how === 'blur' ? { 'fx.gaussian-haze.radius': Math.min(100, Math.max(12, Math.round(size / 5))) } : { 'fx.pixelate.size': Math.min(200, Math.max(16, Math.round(size / 6))) }
    const props: Record<string, PropValue> = { ...clip.props, ...strength, maskShape: 'ellipse', maskFeather: how === 'blur' ? 6 : 2, maskInvert: false }
    const copy: Clip = { ...clip, id, trackId, name: `${clip.name} (${how === 'blur' ? 'Blur' : 'Pixelate'})`, linkedId: undefined, transitionIn: undefined, track: undefined, effects: [...clip.effects, effect], props, keyframes: { ...clip.keyframes, ...kfs } }
    return { tracks, clips: [...seq.clips, copy] }
  })
  editor().selectClips([id])
}

/** Clips that can be pinned to the tracked object of `clip`. */
export const attachable = (seq: Sequence, clip: Clip): Clip[] => seq.clips.filter((c) => c.id !== clip.id && c.kind !== 'audio' && c.start < clipEnd(clip) && clipEnd(c) > clip.start)
