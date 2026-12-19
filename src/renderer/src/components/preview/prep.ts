import type { Clip, MediaAsset, Sequence } from '@shared/project'
import { enhanceOf, keyParams, lensWarp, type Enhance, type KeyParams } from '@engine/picture'
import { sourceTimeAt } from '@engine/playback'
import { getBool, getNum, getStr } from '@engine/properties'
import { speedAt } from '@engine/speed'
import type { Correction } from '@engine/motion/stabilize'
import { matteAt } from '@renderer/lib/playback/mattes'
import { stabilizationAt } from '@renderer/lib/playback/stabilizer'
import { nextFrameId, type FrameOptions, type MediaDrawable } from './layers'

/** What has to be done to a clip's source picture before colour and effects (the compositor's prep pass). */
export interface Prep {
  /** Slow motion: the clip showing the following source frame, and the wanted position between frames. */
  next?: { clip: Clip; target: number; fps: number; flow: boolean }
  stab?: Correction
  lens?: [number, number]
  key?: KeyParams
  enhance?: Enhance & { amount: number }
  matte?: { source: MediaDrawable['source']; serial: number; live: boolean; edge: number; soft: number; invert: boolean }
}

const nextClips = new WeakMap<Clip, Clip>()

/** The clip one source frame later, under its own decoder id. */
export function oneFrameLater(clip: Clip, fps: number): Clip {
  let c = nextClips.get(clip)
  if (!c) {
    const d = 1 / fps
    c = { ...clip, id: nextFrameId(clip.id), sourceIn: clip.sourceIn + d, ...(clip.ramp ? { ramp: clip.ramp.map((p) => ({ ...p, s: p.s + d })) } : {}) }
    nextClips.set(clip, c)
  }
  return c
}

/** The prep work for a clip at time `t`, or null when its source can be used as it is. */
export function prepOf(clip: Clip, asset: MediaAsset | undefined, t: number, opts: FrameOptions, seq: Sequence, shown?: number): Prep | null {
  if (opts.plainId === clip.id) return null
  const p: Prep = {}
  const local = t - clip.start
  const smoothing = getStr(clip, 'slowMotion')
  if (smoothing !== 'Off' && clip.kind === 'video' && asset?.url && asset.fps && asset.fps * speedAt(clip, local) < seq.fps * 0.99) {
    p.next = { clip: oneFrameLater(clip, asset.fps), target: sourceTimeAt(clip, local) * asset.fps, fps: asset.fps, flow: smoothing === 'Optical Flow' }
  }
  const matte = clip.kind === 'video' && asset ? matteAt(clip, asset, shown ?? sourceTimeAt(clip, local), opts.onAsync) : null
  if (matte) {
    const soft = 0.04 + (getNum(clip, 'cutSoft') / 100) * 0.44
    // A higher threshold moves the edge inwards. Empty areas stay empty, and full ones full, at the extremes.
    const edge = 0.5 - (getNum(clip, 'cutShift') / 100) * 0.45
    p.matte = { ...matte, live: false, edge: Math.max(soft + 0.01, Math.min(0.99 - soft, edge)), soft, invert: getBool(clip, 'cutInvert') }
  }
  const stab = clip.kind === 'video' && asset ? stabilizationAt(clip, asset, shown ?? sourceTimeAt(clip, local), opts.onAsync) : null
  if (stab) p.stab = stab
  const lens = lensWarp(clip)
  if (lens) p.lens = lens
  const key = keyParams(clip)
  if (key) p.key = key
  const enhance = enhanceOf(clip)
  if (enhance) p.enhance = enhance
  if (Object.keys(p).length === 0 && opts.matteId !== clip.id) return null
  return p
}
