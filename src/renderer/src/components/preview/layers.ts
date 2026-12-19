import { drawStock } from '@renderer/lib/stock'
import type { Clip, MediaAsset, Sequence } from '@shared/project'
import { cropOf, getBool, getNum, getStr } from '@engine/properties'
import { evaluateClip } from '@engine/keyframes'
import { clipAtTime } from '@engine/timeline'
import { sourceTimeAt } from '@engine/playback'
import { sourceAt, speedAt } from '@engine/speed'
import { entering, transitionAt } from '@engine/effects/applied'
import { drawSticker } from '@renderer/lib/stickers'
import { drawTitle, titleLayout } from '@renderer/lib/textEngine'
import { getImage } from '@renderer/lib/media'
import { parkInactive, prerollVideo, videoFrameFor } from '@renderer/lib/playback/videoSources'

/**
 * What the preview draws, independent of how: clip geometry, hit testing,
 * frame sources for imported media, and Canvas 2D drawing of titles,
 * stickers and stock backgrounds. Shared by the WebGL2 compositor and the Canvas 2D
 * fallback so both place and animate everything identically.
 */

export interface FrameOptions {
  media: MediaAsset[]
  /** Decode proxies instead of originals when they exist. */
  useProxies: boolean
  /** Called when an image/frame that was not ready yet becomes available. */
  onAsync?: () => void
  /** Transport state, so video decoders can play natively in sync with the clock. */
  playing?: boolean
  rate?: number
  /** Seconds until the clock starts (audio becomes audible); 0 once running. */
  untilStart?: number
  /** Timeline seconds between drawing this frame and it appearing on screen (one refresh). */
  lead?: number
  /** Rendering a still (snapshot/export frame): never use play mode. */
  still?: boolean
  /** Draw this clip without its crop (the crop tool shows the whole picture). */
  uncropId?: string | null
  /** Draw this clip's file as it is, without keys, cutouts and stabilization (the cutout tool is open). */
  plainId?: string | null
  /** Leave this clip out (its text is being edited in place, in an HTML field over the player). */
  hideId?: string | null
  /** Show this clip's transparency (keys and cutouts) as black and white. */
  matteId?: string | null
  /** Decoded frames from elsewhere (the export's decoder) instead of the preview's video elements. */
  frames?: FrameProvider
  /** Before/after split view: left of this position (0..1) the frame shows without colour and effects. */
  compare?: number | null
}

/** A decoded picture in memory (RGBA). */
export interface RawFrame {
  width: number
  height: number
  data: Uint8Array
  /** One byte per pixel (masks) instead of RGBA. */
  gray?: boolean
}

/** Supplies exact source frames to the compositor (export). */
export interface FrameProvider {
  frame(clip: Clip, asset: MediaAsset, sourceTime: number): { source: RawFrame; serial: number; time: number } | undefined
}

let mediaArray: MediaAsset[] | null = null
let mediaById = new Map<string, MediaAsset>()

/** Updates the id → asset lookup used by geometry and drawing (rebuilt only when the array changes). */
export function setMediaLibrary(media: MediaAsset[] | undefined): void {
  if (!media || media === mediaArray) return
  mediaArray = media
  mediaById = new Map(media.map((m) => [m.id, m]))
}

export const assetOf = (clip: Clip): MediaAsset | undefined => (clip.mediaId ? mediaById.get(clip.mediaId) : undefined)
/** Media with a file that can be read (or a compound clip), as opposed to missing media. */
export const isReal = (a: MediaAsset | undefined): a is MediaAsset => !!a?.url || !!a?.compound

const STICKER_SIZE = 360

export interface ClipGeometry {
  /** Center in sequence pixels. */
  cx: number
  cy: number
  /** Unscaled content size in sequence pixels (after cropping). */
  w: number
  h: number
  /** Radians. */
  rotation: number
  scaleX: number
  scaleY: number
  /** Part of the picture that is shown, as fractions of the uncropped picture (0,0,1,1 = all of it). */
  src: { x: number; y: number; w: number; h: number }
}

// ------------------------------------------------------------ animation

/** Length of a motion In/Out preset (seconds), at most half the clip. */
export const MOTION_SECONDS = 0.8

const easeOutCubic = (p: number) => 1 - Math.pow(1 - p, 3)

/**
 * Multiplies/offsets transform and opacity for a motion In/Out preset at
 * progress p (0 = fully "out", 1 = settled). `dir` is +1 for In, −1 for Out.
 */
function applyMotion(preset: string, p: number, dir: 1 | -1, H: number, m: { scale: number; dx: number; dy: number; rot: number; alpha: number }) {
  const e = easeOutCubic(Math.min(1, Math.max(0, p)))
  switch (preset) {
    case 'Fade':
      m.alpha *= e
      break
    case 'Zoom In':
      m.scale *= 0.5 + 0.5 * e
      m.alpha *= e
      break
    case 'Zoom Out':
      m.scale *= 1.5 - 0.5 * e
      m.alpha *= e
      break
    case 'Slide Up':
      // In: rises from below. Out: keeps rising out of frame.
      m.dy += (1 - e) * H * 0.5 * dir
      break
    case 'Slide Down':
      m.dy -= (1 - e) * H * 0.5 * dir
      break
    case 'Rotate In':
      m.rot -= (1 - e) * 90 * dir
      m.scale *= 0.6 + 0.4 * e
      m.alpha *= e
      break
    case 'Bounce': {
      const q = Math.min(1, Math.max(0, p))
      m.scale *= 1 - Math.pow(1 - q, 2) * Math.cos(q * Math.PI * 3)
      break
    }
  }
}

const motionCache = new WeakMap<Clip, { t: number; out: Clip }>()

/**
 * The clip as drawn at timeline time `t`: keyframed properties evaluated and
 * the motion In/Out presets applied. Returns the same object when nothing is
 * animated, so per-clip caches stay valid.
 */
export function animatedClip(clip: Clip, seq: Sequence, t: number): Clip {
  const local = t - clip.start
  const base = evaluateClip(clip, local)
  if (clip.kind === 'audio' || clip.kind === 'title') return base // titles use their own text animations
  const mIn = getStr(base, 'motionIn')
  const mOut = getStr(base, 'motionOut')
  if (mIn === 'None' && mOut === 'None') return base
  const hit = motionCache.get(base)
  if (hit && hit.t === t) return hit.out
  const len = Math.min(MOTION_SECONDS, clip.duration / 2)
  const m = { scale: 1, dx: 0, dy: 0, rot: 0, alpha: 1 }
  const H = seq.resolution.height
  if (mIn === 'Ken Burns') m.scale *= 1 + 0.12 * Math.min(1, Math.max(0, local / clip.duration))
  else if (mIn !== 'None' && local < len) applyMotion(mIn, local / len, 1, H, m)
  if (mOut === 'Ken Burns') m.scale *= 1.12 - 0.12 * Math.min(1, Math.max(0, local / clip.duration))
  else if (mOut !== 'None' && clip.duration - local < len) applyMotion(mOut, (clip.duration - local) / len, -1, H, m)
  if (m.scale === 1 && m.dx === 0 && m.dy === 0 && m.rot === 0 && m.alpha === 1) return base
  const out: Clip = {
    ...base,
    props: {
      ...base.props,
      scale: getNum(base, 'scale') * m.scale,
      posX: getNum(base, 'posX') + m.dx,
      posY: getNum(base, 'posY') + m.dy,
      rotation: getNum(base, 'rotation') + m.rot,
      opacity: getNum(base, 'opacity') * m.alpha
    }
  }
  motionCache.set(base, { t, out })
  return out
}

/**
 * Where a clip is drawn. Pass an animated clip (see `animatedClip`) for the
 * geometry at a given time. `uncropped` returns the whole picture's box (the
 * crop tool draws it as the area you can crop within).
 */
export function clipGeometry(clip: Clip, seq: Sequence, uncropped = false): ClipGeometry {
  const { width: W, height: H } = seq.resolution
  let w = W
  let h = H
  if (clip.kind === 'title') {
    const l = titleLayout(clip, W)
    w = l.w
    h = l.h
  } else if (clip.kind === 'sticker') {
    w = h = STICKER_SIZE
  } else {
    // Imported media is fitted inside the frame with its own aspect ratio.
    const a = assetOf(clip)
    if (a?.width && a.height) {
      const fit = Math.min(W / a.width, H / a.height)
      w = a.width * fit
      h = a.height * fit
    }
  }
  const scale = getNum(clip, 'scale') / 100
  const g: ClipGeometry = {
    cx: W / 2 + getNum(clip, 'posX'),
    cy: H / 2 + getNum(clip, 'posY'),
    w,
    h,
    rotation: (getNum(clip, 'rotation') * Math.PI) / 180,
    scaleX: scale * (getBool(clip, 'flipH') ? -1 : 1),
    scaleY: scale * (getBool(clip, 'flipV') ? -1 : 1),
    src: { x: 0, y: 0, w: 1, h: 1 }
  }
  if (uncropped || !takesColor(clip)) return g
  // Cropping keeps the rest of the picture where it was: the box shrinks around the kept part.
  const c = cropOf(clip)
  if (c.l + c.t + c.r + c.b === 0) return g
  const ox = ((c.l - c.r) / 2) * w * g.scaleX
  const oy = ((c.t - c.b) / 2) * h * g.scaleY
  const cos = Math.cos(g.rotation)
  const sin = Math.sin(g.rotation)
  return {
    ...g,
    cx: g.cx + ox * cos - oy * sin,
    cy: g.cy + ox * sin + oy * cos,
    w: w * (1 - c.l - c.r),
    h: h * (1 - c.t - c.b),
    src: { x: c.l, y: c.t, w: 1 - c.l - c.r, h: 1 - c.t - c.b }
  }
}

/** The corners of a geometry's box in sequence pixels: top-left, top-right, bottom-right, bottom-left. */
export function boxCorners(g: ClipGeometry): [number, number][] {
  const hw = (g.w * g.scaleX) / 2
  const hh = (g.h * g.scaleY) / 2
  const cos = Math.cos(g.rotation)
  const sin = Math.sin(g.rotation)
  return (
    [
      [-hw, -hh],
      [hw, -hh],
      [hw, hh],
      [-hw, hh]
    ] as const
  ).map(([x, y]) => [g.cx + x * cos - y * sin, g.cy + x * sin + y * cos])
}

/** Visible visual clips at `t`, top of the stack first, animated to their state at `t`. */
export function visibleClipsAt(seq: Sequence, t: number, hideId?: string | null): Clip[] {
  const out: Clip[] = []
  for (const track of seq.tracks) {
    if (track.kind !== 'video' || track.hidden) continue
    const clip = clipAtTime(seq.clips, track.id, t)
    if (clip && clip.id !== hideId) out.push(animatedClip(clip, seq, t))
  }
  return out
}

/** Topmost clip whose transformed box contains the point (sequence pixels). */
export function hitTest(seq: Sequence, t: number, x: number, y: number): Clip | undefined {
  for (const clip of visibleClipsAt(seq, t)) {
    const g = clipGeometry(clip, seq)
    const dx = x - g.cx
    const dy = y - g.cy
    const cos = Math.cos(-g.rotation)
    const sin = Math.sin(-g.rotation)
    const lx = (dx * cos - dy * sin) / Math.abs(g.scaleX || 1e-6)
    const ly = (dx * sin + dy * cos) / Math.abs(g.scaleY || 1e-6)
    if (Math.abs(lx) <= g.w / 2 && Math.abs(ly) <= g.h / 2) return clip
  }
  return undefined
}

export const clipOpacity = (clip: Clip): number => Math.min(1, Math.max(0, getNum(clip, 'opacity') / 100))

/** Imported media whose picture comes from a file (as opposed to drawn titles, stickers and stock). */
export function isMediaLayer(clip: Clip): boolean {
  return (clip.kind === 'video' || clip.kind === 'image') && isReal(assetOf(clip))
}

/** Colour and effects apply to pictures, not to titles and stickers. */
export const takesColor = (clip: Clip): boolean => clip.kind === 'video' || clip.kind === 'image'

/** A picture to draw for a media layer: the whole source, or a sub-rectangle of it (filmstrip tile). */
export interface MediaDrawable {
  source: HTMLVideoElement | HTMLImageElement | RawFrame
  /** Changes when the source shows a new picture (videos); constant for images. */
  serial: number
  /** True while a video element is playing (its picture changes every frame). */
  live: boolean
  sx: number
  sy: number
  sw: number
  sh: number
  /** Source seconds of the frame it shows, when known. */
  time?: number
}

/**
 * The best available picture of an imported media clip at `t`: the decoded
 * video frame, else the nearest filmstrip tile, else the poster thumbnail.
 */
export function mediaDrawable(clip: Clip, asset: MediaAsset, t: number, opts: FrameOptions, boxAspect: number): MediaDrawable | undefined {
  if (asset.type === 'image' && asset.url) {
    const img = getImage(asset.url, opts.onAsync)
    return img ? { source: img, serial: 0, live: false, sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight } : undefined
  }
  const local = t - clip.start
  if (opts.frames) {
    const f = opts.frames.frame(clip, asset, sourceTimeAt(clip, local))
    return f ? { source: f.source, serial: f.serial, live: false, sx: 0, sy: 0, sw: f.source.width, sh: f.source.height, time: f.time } : undefined
  }
  const playing = !opts.still && !!opts.playing
  const v = videoFrameFor({ clip, asset, time: t, useProxies: opts.useProxies, playing, untilStart: opts.untilStart ?? 0, lead: opts.lead ?? 0, rate: opts.rate ?? 1 })
  if (v) return { source: v.el, serial: v.serial, live: playing && !v.el.paused, sx: 0, sy: 0, sw: v.el.videoWidth, sh: v.el.videoHeight, time: v.time }
  // Fallback: nearest filmstrip tile (letterboxed inside its tile), then the poster.
  const st = sourceTimeAt(clip, local)
  const fs = asset.filmstrip
  if (fs) {
    const img = getImage(fs.url, opts.onAsync)
    if (img) {
      const idx = Math.min(fs.frames - 1, Math.max(0, Math.floor((st / Math.max(asset.duration, 0.001)) * fs.frames)))
      const cw = Math.min(fs.tileWidth, fs.tileHeight * boxAspect)
      const ch = cw / boxAspect
      return { source: img, serial: idx, live: false, sx: idx * fs.tileWidth + (fs.tileWidth - cw) / 2, sy: (fs.tileHeight - ch) / 2, sw: cw, sh: ch }
    }
  }
  if (asset.thumbUrl) {
    const img = getImage(asset.thumbUrl, opts.onAsync)
    if (img) return { source: img, serial: 0, live: false, sx: 0, sy: 0, sw: img.naturalWidth, sh: img.naturalHeight }
  }
  return undefined
}

/** Colour of imported media whose frames are still loading: a neutral placeholder, never a fake picture. */
export const PLACEHOLDER_COLOR = '#16171a'

/** True when the picture of a drawn clip doesn't change over time. */
export const isStillPicture = (clip: Clip): boolean => clip.kind === 'image' || !clip.glyph

/** The picture of a clip without a media file, centred on the origin: a stock background, an empty template place, or a note that the file is missing. */
export function drawPicture(ctx: CanvasRenderingContext2D, clip: Clip, local: number, w: number, h: number) {
  ctx.save()
  ctx.translate(-w / 2, -h / 2)
  const stock = clip.glyph?.startsWith('stock:') && drawStock(ctx, clip.glyph.slice(6), sourceAt(clip, local), w, h)
  if (!stock) {
    const n = clip.placeholder
    const g = ctx.createLinearGradient(0, 0, w, h)
    const hue = 205 + ((n ?? 0) * 47) % 130
    g.addColorStop(0, n === undefined ? '#2a2022' : `hsl(${hue} 32% 34%)`)
    g.addColorStop(1, n === undefined ? '#1b1718' : `hsl(${hue + 25} 36% 20%)`)
    ctx.fillStyle = g
    ctx.fillRect(0, 0, w, h)
    const m = Math.min(w, h)
    const text = (s: string, size: number, y: number, color: string) => {
      ctx.font = `600 ${m * size}px Inter, sans-serif`
      ctx.fillStyle = color
      ctx.fillText(s, w / 2, y, w * 0.88)
    }
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    if (n === undefined) {
      text('Media missing', 0.06, h / 2 - m * 0.035, '#f5b83d')
      text(clip.name, 0.034, h / 2 + m * 0.045, 'rgba(255,255,255,0.6)')
    } else {
      ctx.strokeStyle = 'rgba(255,255,255,0.35)'
      ctx.lineWidth = m * 0.004
      ctx.setLineDash([m * 0.03, m * 0.02])
      ctx.strokeRect(m * 0.05, m * 0.05, w - m * 0.1, h - m * 0.1)
      text(String(n), 0.1, m * 0.17, 'rgba(255,255,255,0.6)')
      text('Your picture or video', 0.034, m * 0.26, 'rgba(255,255,255,0.5)')
    }
  }
  ctx.restore()
}

/**
 * Draws a title, sticker or other drawn clip in place (its transform applied)
 * onto a context already scaled to sequence pixels. Opacity, blend mode, drop
 * shadow, colour and effects are the caller's job.
 */
export function drawCanvasLayer(ctx: CanvasRenderingContext2D, clip: Clip, seq: Sequence, t: number, uncropped = false): void {
  const local = t - clip.start
  const g = clipGeometry(clip, seq, true)
  ctx.save()
  ctx.translate(g.cx, g.cy)
  ctx.rotate(g.rotation)
  ctx.scale(g.scaleX, g.scaleY)
  if (clip.kind === 'title') drawTitle(ctx, clip, local, seq.resolution.width, seq.resolution.height)
  else if (clip.kind === 'sticker') drawSticker(ctx, clip, local, STICKER_SIZE)
  else {
    const c = clipGeometry(clip, seq, uncropped).src
    if (c.w < 1 || c.h < 1) {
      ctx.beginPath()
      ctx.rect(-g.w / 2 + c.x * g.w, -g.h / 2 + c.y * g.h, c.w * g.w, c.h * g.h)
      ctx.clip()
    }
    drawPicture(ctx, clip, local, g.w, g.h)
  }
  ctx.restore()
}

const instances = new WeakMap<Sequence, Map<string, Sequence>>()

/**
 * A compound clip's timeline as this clip plays it. Clip ids are made unique
 * per use, so two uses of the same compound (a split one during a transition)
 * each get their own video decoders.
 */
export function nestedFrame(clip: Clip, compound: Sequence, t: number, opts: FrameOptions): { seq: Sequence; t: number; opts: FrameOptions } {
  let byClip = instances.get(compound)
  if (!byClip) instances.set(compound, (byClip = new Map()))
  let seq = byClip.get(clip.id)
  if (!seq) {
    seq = { ...compound, clips: compound.clips.map((c) => ({ ...c, id: `${clip.id}/${c.id}` })) }
    byClip.set(clip.id, seq)
  }
  const local = t - clip.start
  const speed = speedAt(clip, local)
  return {
    seq,
    t: sourceTimeAt(clip, local),
    opts: { ...opts, uncropId: null, plainId: null, hideId: null, matteId: null, compare: null, playing: opts.playing && !clip.reversed && clip.kind === 'video', rate: (opts.rate ?? 1) * speed, lead: (opts.lead ?? 0) * speed }
  }
}

/** How far ahead (timeline seconds, at 1×) upcoming video clips are pre-rolled during playback. */
const PREROLL_SECONDS = 1

/**
 * After a frame is drawn: pre-roll video clips that start soon (so cuts are
 * seamless) and park decoders of clips that are no longer on screen.
 */
export function syncVideoPool(seq: Sequence, t: number, opts: FrameOptions): void {
  const active = new Set<string>()
  collectActive(seq, t, opts, active, 0)
  parkInactive(active)
}

function collectActive(seq: Sequence, t: number, opts: FrameOptions, active: Set<string>, depth: number): void {
  const visible = visibleClipsAt(seq, t)
  // Both clips of a transition play until it ends.
  const shown = visible.flatMap((c) => {
    const tr = transitionAt(seq, c, t)
    return tr?.beforeCut ? [c, tr.to] : tr?.from ? [c, tr.from] : [c]
  })
  for (const c of shown) {
    active.add(c.id)
    active.add(nextFrameId(c.id))
    const asset = assetOf(c)
    if (asset?.compound && depth < 8) {
      const inner = nestedFrame(c, asset.compound, t, opts)
      collectActive(inner.seq, inner.t, inner.opts, active, depth + 1)
    }
  }
  if (!opts.playing || (opts.rate ?? 1) <= 0) return
  const horizon = t + PREROLL_SECONDS * (opts.rate ?? 1)
  const hidden = new Set(seq.tracks.filter((tr) => tr.kind !== 'video' || tr.hidden).map((tr) => tr.id))
  for (const c of seq.clips) {
    if (c.kind !== 'video' || hidden.has(c.trackId) || c.start <= t) continue
    // A clip with a transition comes in before its cut.
    const clip = entering(seq, c)
    if (clip.start <= t || clip.start > horizon) continue
    const asset = assetOf(clip)
    if (asset?.url) {
      prerollVideo(clip, asset, opts.useProxies)
      active.add(clip.id)
    } else if (asset?.compound && depth < 8) {
      const inner = nestedFrame(clip, asset.compound, clip.start, opts)
      collectActive(inner.seq, Math.max(0, inner.t - 1e-3), inner.opts, active, depth + 1)
    }
  }
}

/** Pool id of the second decoder that shows a clip's following frame (slow motion). */
export const nextFrameId = (id: string): string => `${id}~next`
