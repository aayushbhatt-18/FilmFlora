import type { Clip, PropValue } from '@shared/project'
import { analyzeEnhance, formatEnhance } from '@engine/picture'
import { getStr, type MASK_SHAPES } from '@engine/properties'
import { clipEnd } from '@engine/timeline'
import { activeRenderer } from '@renderer/components/preview/previewStats'
import { clipPixels } from '@renderer/lib/colorMatch'
import { useEditor } from '@renderer/store/editorStore'

/** Actions behind the picture tools of the Video tab: Auto Enhance, chroma key and masks. */

const editor = () => useEditor.getState()
const clipById = (id: string): Clip | undefined => editor().sequence.clips.find((c) => c.id === id)

/** Brings the playhead onto the clip so its picture can be edited in the player. */
function showClip(c: Clip): void {
  const s = editor()
  if (s.playhead < c.start || s.playhead >= clipEnd(c)) s.seek(c.start)
}

/** Turns Auto Enhance on or off. It measures the clip the first time, or whenever `again` is set. */
export async function setAutoEnhance(clipId: string, on: boolean, again = false): Promise<void> {
  const s = editor()
  const c = clipById(clipId)
  if (!c) return
  if (!on) return s.setClipProp(clipId, 'autoEnhance', false)
  let enhanceFit = getStr(c, 'enhanceFit')
  if (!enhanceFit || again) {
    const inside = s.playhead >= c.start && s.playhead < clipEnd(c)
    try {
      const fit = analyzeEnhance(await clipPixels(c, s.media.find((m) => m.id === c.mediaId), inside ? s.playhead - c.start : c.duration / 2))
      if (!fit) return s.pushToast('There is too little in this picture to enhance. Move the playhead to another frame and try again.', 'warning')
      enhanceFit = formatEnhance(fit)
    } catch (err) {
      return s.pushToast(`Auto Enhance isn't possible yet: ${(err as Error).message}.`, 'warning')
    }
  }
  editor().setClipProps(clipId, { autoEnhance: true, enhanceFit })
}

/** Lets the user click the screen colour in the player. */
export function pickKeyColor(clipId: string): void {
  const s = editor()
  const c = clipById(clipId)
  if (!c) return
  showClip(c)
  s.setMatte(null)
  s.setPlayerTool({ kind: 'key', clipId })
}

const PLACEMENT = /^(pos[XY]|scale|rotation|flip[HV]|crop[LTRB]|stabiliz|lens)/

/** The clip's own colour (before keying and grading) at a point of the frame, as #RRGGBB. Null outside the clip. */
export function colorAt(clipId: string, x: number, y: number): string | null {
  const s = editor()
  const c = clipById(clipId)
  const r = activeRenderer()
  if (!c || !r) return null
  const only = <T,>(o: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(o).filter(([k]) => PLACEMENT.test(k)))
  const plain: Clip = { ...c, effects: [], transitionIn: undefined, props: only(c.props), keyframes: only(c.keyframes) }
  const { width, height } = s.sequence.resolution
  const W = Math.min(1280, width)
  const H = Math.round((W * height) / width)
  const seq = { ...s.sequence, clips: [plain], tracks: s.sequence.tracks.map((t) => ({ ...t, hidden: false })) }
  const frame = r.capture(seq, s.playhead, { media: s.media, useProxies: s.useProxies }, W, H)
  const px = Math.min(W - 3, Math.max(2, Math.round((x / width) * W)))
  const py = Math.min(H - 3, Math.max(2, Math.round((y / height) * H)))
  // The average of 5×5 pixels, so noise doesn't decide.
  const d = frame.getContext('2d')!.getImageData(px - 2, py - 2, 5, 5).data
  const sum = [0, 0, 0]
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) sum[k] += d[i + k]
  return `#${sum.map((v) => Math.round(v / 25).toString(16).padStart(2, '0')).join('').toUpperCase()}`
}

/** Selects a mask shape and opens it for editing in the player. */
export function chooseMask(clipId: string, shape: (typeof MASK_SHAPES)[number]): void {
  const s = editor()
  const c = clipById(clipId)
  if (!c) return
  if (shape === 'none') {
    s.setClipProp(clipId, 'maskShape', 'none')
    s.setPlayerTool(null)
    return
  }
  const values: Record<string, PropValue> = { maskShape: shape }
  const draw = shape === 'pen' && !getStr(c, 'maskPath')
  // A pen path is drawn on the whole picture; other shapes start at a handy size.
  if (shape === 'pen' && getStr(c, 'maskShape') !== 'pen') Object.assign(values, { maskX: 0, maskY: 0, maskW: 100, maskH: 100, maskRot: 0 })
  else if (shape !== 'pen' && getStr(c, 'maskShape') === 'pen') Object.assign(values, { maskW: 60, maskH: 60 })
  s.setClipProps(clipId, values)
  showClip(c)
  s.setPlayerTool({ kind: 'mask', clipId, drawing: draw || undefined })
}

/** Throws the pen path away and starts drawing a new one. */
export function redrawPen(clipId: string): void {
  const c = clipById(clipId)
  if (!c) return
  editor().setClipProps(clipId, { maskPath: '', maskX: 0, maskY: 0, maskW: 100, maskH: 100, maskRot: 0 })
  showClip(c)
  editor().setPlayerTool({ kind: 'mask', clipId, drawing: true })
}
