/**
 * Mattes (one greyscale mask per video frame) are stored as a data file of
 * deflated frames plus an index, so the player can read any frame at random
 * and both the preview and the export use exactly the same masks.
 *
 * Index (Uint32, little endian): magic, width, height, fps × 1000, first
 * frame, frame count, then count + 1 byte offsets into the data file.
 */
const MAGIC = 0x4d464331
const HEAD = 6

export interface MatteIndex {
  w: number
  h: number
  fps: number
  first: number
  count: number
  offsets: Uint32Array
}

export function writeMatteIndex(m: Omit<MatteIndex, 'count'>): Uint32Array<ArrayBuffer> {
  const out = new Uint32Array(HEAD + m.offsets.length)
  out.set([MAGIC, m.w, m.h, Math.round(m.fps * 1000), m.first, m.offsets.length - 1])
  out.set(m.offsets, HEAD)
  return out
}

export function readMatteIndex(buf: ArrayBuffer): MatteIndex {
  const v = new Uint32Array(buf, 0, Math.floor(buf.byteLength / 4))
  if (v.length < HEAD + 1 || v[0] !== MAGIC || v.length !== HEAD + v[5] + 1) throw new Error('The cutout file is damaged')
  return { w: v[1], h: v[2], fps: v[3] / 1000, first: v[4], count: v[5], offsets: v.slice(HEAD) }
}

/** Index of the stored mask that belongs to source time `t` (clamped to what is stored). */
export const matteFrameAt = (m: Pick<MatteIndex, 'fps' | 'first' | 'count'>, t: number): number => Math.max(0, Math.min(m.count - 1, Math.floor(t * m.fps + 1e-2) - m.first))
