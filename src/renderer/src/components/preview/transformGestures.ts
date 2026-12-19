import type { Clip, Sequence } from '@shared/project'
import { cropOf, getNum } from '@engine/properties'
import { evaluateClip } from '@engine/keyframes'
import { clipGeometry, type ClipGeometry } from './layers'

/**
 * Direct manipulation in the player: the maths behind dragging a clip, its
 * scale and rotation handles, and the crop handles. Pure functions of the
 * gesture's start state and the pointer position (sequence pixels), so a
 * drag recomputes from where it started and never accumulates rounding.
 */

export type CropEdge = 'l' | 'r' | 't' | 'b' | 'tl' | 'tr' | 'br' | 'bl' | 'move'

export type Gesture =
  | { kind: 'move'; id: string; x0: number; y0: number; posX: number; posY: number }
  | { kind: 'scale'; id: string; cx: number; cy: number; d0: number; s0: number }
  | { kind: 'rotate'; id: string; cx: number; cy: number; a0: number; r0: number }
  | { kind: 'crop'; id: string; edge: CropEdge; g: ClipGeometry; crop0: { l: number; t: number; r: number; b: number }; u0: number; v0: number }

/** Pixels (in sequence space) within which a moved clip's centre snaps to the frame's centre lines. */
export const CENTER_SNAP_PX = 12
/** The crop keeps at least this much of the picture on each axis (fraction). */
const MIN_KEEP = 0.02

/** The clip's own (keyframe-evaluated) transform at the playhead: what a gesture edits. */
export const editedClip = (clip: Clip, playhead: number): Clip => evaluateClip(clip, Math.min(clip.duration, Math.max(0, playhead - clip.start)))

/** Pointer position in the uncropped picture's own coordinates: (0,0) top-left … (1,1) bottom-right. */
export function toPictureUV(g: ClipGeometry, x: number, y: number): { u: number; v: number } {
  const dx = x - g.cx
  const dy = y - g.cy
  const cos = Math.cos(-g.rotation)
  const sin = Math.sin(-g.rotation)
  const lx = dx * cos - dy * sin
  const ly = dx * sin + dy * cos
  // Dividing by the signed scale undoes flips too, so crop sides stay sides of the picture.
  return { u: lx / (g.w * (g.scaleX || 1e-6)) + 0.5, v: ly / (g.h * (g.scaleY || 1e-6)) + 0.5 }
}

export function startMove(clip: Clip, playhead: number, x: number, y: number): Gesture {
  const c = editedClip(clip, playhead)
  return { kind: 'move', id: clip.id, x0: x, y0: y, posX: getNum(c, 'posX'), posY: getNum(c, 'posY') }
}

export function startScale(clip: Clip, seq: Sequence, playhead: number, x: number, y: number): Gesture {
  const c = editedClip(clip, playhead)
  const g = clipGeometry(c, seq)
  return { kind: 'scale', id: clip.id, cx: g.cx, cy: g.cy, d0: Math.max(1, Math.hypot(x - g.cx, y - g.cy)), s0: getNum(c, 'scale') }
}

export function startRotate(clip: Clip, seq: Sequence, playhead: number, x: number, y: number): Gesture {
  const c = editedClip(clip, playhead)
  const g = clipGeometry(c, seq)
  return { kind: 'rotate', id: clip.id, cx: g.cx, cy: g.cy, a0: Math.atan2(y - g.cy, x - g.cx), r0: getNum(c, 'rotation') }
}

export function startCrop(clip: Clip, seq: Sequence, playhead: number, edge: CropEdge, x: number, y: number): Gesture {
  const c = editedClip(clip, playhead)
  const g = clipGeometry(c, seq, true)
  const { u, v } = toPictureUV(g, x, y)
  return { kind: 'crop', id: clip.id, edge, g, crop0: cropOf(c), u0: u, v0: v }
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const round1 = (v: number) => Math.round(v * 10) / 10

/**
 * The property values a gesture produces with the pointer at (x, y).
 * `shift` constrains: rotation snaps to 15°, moves lock to one axis.
 * `snap` lets a moved clip's centre snap to the frame's centre lines; the
 * returned `guides` say which centre lines it snapped to (for drawing).
 */
export function gestureValues(
  g: Gesture,
  x: number,
  y: number,
  opts: { shift?: boolean; snap?: boolean } = {}
): { values: Record<string, number>; guides?: { v: boolean; h: boolean } } {
  switch (g.kind) {
    case 'move': {
      let dx = x - g.x0
      let dy = y - g.y0
      if (opts.shift) {
        if (Math.abs(dx) > Math.abs(dy)) dy = 0
        else dx = 0
      }
      let posX = g.posX + dx
      let posY = g.posY + dy
      const guides = { v: false, h: false }
      if (opts.snap) {
        if (Math.abs(posX) < CENTER_SNAP_PX) {
          posX = 0
          guides.v = true
        }
        if (Math.abs(posY) < CENTER_SNAP_PX) {
          posY = 0
          guides.h = true
        }
      }
      return { values: { posX: Math.round(posX), posY: Math.round(posY) }, guides }
    }
    case 'scale': {
      const d = Math.hypot(x - g.cx, y - g.cy)
      return { values: { scale: round1(clamp((g.s0 * d) / g.d0, 0, 500)) } }
    }
    case 'rotate': {
      const a = Math.atan2(y - g.cy, x - g.cx)
      let deg = g.r0 + ((a - g.a0) * 180) / Math.PI
      // Keep the value continuous within the schema's range.
      while (deg > 360) deg -= 360
      while (deg < -360) deg += 360
      if (opts.shift) deg = Math.round(deg / 15) * 15
      return { values: { rotation: round1(deg) } }
    }
    case 'crop': {
      const { u, v } = toPictureUV(g.g, x, y)
      let { l, t, r, b } = g.crop0
      const e = g.edge
      if (e === 'move') {
        const du = clamp(u - g.u0, -l, r)
        const dv = clamp(v - g.v0, -t, b)
        l += du
        r -= du
        t += dv
        b -= dv
      } else {
        if (e.includes('l')) l = clamp(u, 0, 1 - r - MIN_KEEP)
        if (e.includes('r')) r = clamp(1 - u, 0, 1 - l - MIN_KEEP)
        if (e.includes('t')) t = clamp(v, 0, 1 - b - MIN_KEEP)
        if (e.includes('b')) b = clamp(1 - v, 0, 1 - t - MIN_KEEP)
      }
      return { values: { cropL: round1(l * 100), cropT: round1(t * 100), cropR: round1(r * 100), cropB: round1(b * 100) } }
    }
  }
}

/**
 * Crop values that keep the largest centred region of the picture with the
 * given aspect ratio (width / height, in sequence pixels), or no crop for null.
 */
export function cropForAspect(clip: Clip, seq: Sequence, aspect: number | null): Record<string, number> {
  if (!aspect) return { cropL: 0, cropT: 0, cropR: 0, cropB: 0 }
  const g = clipGeometry(clip, seq, true)
  const pic = g.w / g.h
  if (pic > aspect) {
    const keep = aspect / pic
    const side = round1(((1 - keep) / 2) * 100)
    return { cropL: side, cropR: side, cropT: 0, cropB: 0 }
  }
  const keep = pic / aspect
  const side = round1(((1 - keep) / 2) * 100)
  return { cropL: 0, cropR: 0, cropT: side, cropB: side }
}
