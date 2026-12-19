import type { Clip, MediaAsset } from '@shared/project'
import { colorStats, formatMatch, matchColors } from '@engine/colorPro'
import { sourceTimeAt } from '@engine/playback'
import { drawPicture } from '@renderer/components/preview/layers'
import { activeRenderer } from '@renderer/components/preview/previewStats'
import { useEditor } from '@renderer/store/editorStore'
import { getImage } from './media'

/** Color Match: fits a clip's colours to a reference picture. */

const W = 160
const H = 90

const loadImage = (url: string): Promise<HTMLImageElement> =>
  new Promise((resolve, reject) => {
    const tryNow = () => {
      const img = getImage(url, tryNow)
      if (img) {
        clearTimeout(timer)
        resolve(img)
      }
    }
    const timer = setTimeout(() => reject(new Error('its picture could not be loaded')), 5000)
    tryNow()
  })

function canvas(): CanvasRenderingContext2D {
  const c = document.createElement('canvas')
  c.width = W
  c.height = H
  return c.getContext('2d', { willReadFrequently: true })!
}

/** A small ungraded picture of the clip at clip-local time `local` (from its filmstrip, so nothing has to be decoded). */
export async function clipPixels(clip: Clip, asset: MediaAsset | undefined, local: number): Promise<Uint8ClampedArray> {
  const ctx = canvas()
  if (asset?.url) {
    if (asset.type === 'video' && asset.filmstrip) {
      const fs = asset.filmstrip
      const img = await loadImage(fs.url)
      const i = Math.min(fs.frames - 1, Math.max(0, Math.floor((sourceTimeAt(clip, local) / Math.max(asset.duration, 1e-3)) * fs.frames)))
      ctx.drawImage(img, i * fs.tileWidth, 0, fs.tileWidth, fs.tileHeight, 0, 0, W, H)
    } else {
      const url = asset.type === 'image' ? asset.url : asset.thumbUrl
      if (!url) throw new Error('its thumbnails are still being made')
      ctx.drawImage(await loadImage(url), 0, 0, W, H)
    }
  } else {
    ctx.translate(W / 2, H / 2)
    ctx.scale(W / 1920, H / 1080)
    drawPicture(ctx, clip, local, 1920, 1080)
  }
  return ctx.getImageData(0, 0, W, H).data
}

export interface ColorReference {
  label: string
  pixels: Uint8ClampedArray
  preview: string
}

/** The frame in the player right now, as a reference. */
export function referenceFromPlayer(): ColorReference {
  const r = activeRenderer()
  if (!r) throw new Error('the player is not ready')
  const s = useEditor.getState()
  const frame = r.capture(s.sequence, s.playhead, { media: s.media, useProxies: s.useProxies }, W, H)
  return { label: 'Frame from the player', pixels: frame.getContext('2d')!.getImageData(0, 0, W, H).data, preview: frame.toDataURL('image/jpeg', 0.8) }
}

/** A picture file as a reference. */
export async function referenceFromFile(file: File): Promise<ColorReference> {
  const bitmap = await createImageBitmap(file)
  const ctx = canvas()
  ctx.drawImage(bitmap, 0, 0, W, H)
  bitmap.close()
  return { label: file.name, pixels: ctx.getImageData(0, 0, W, H).data, preview: ctx.canvas.toDataURL('image/jpeg', 0.8) }
}

/** The `match` property that gives the clip the reference's colours. */
export async function fitMatch(clip: Clip, asset: MediaAsset | undefined, ref: ColorReference, playhead: number): Promise<string> {
  const local = playhead >= clip.start && playhead < clip.start + clip.duration ? playhead - clip.start : clip.duration / 2
  const from = colorStats(await clipPixels(clip, asset, local))
  const to = colorStats(ref.pixels)
  if (!from) throw new Error('the clip is too dark to match')
  if (!to) throw new Error('the reference is too dark to match')
  return formatMatch(matchColors(from, to))
}
