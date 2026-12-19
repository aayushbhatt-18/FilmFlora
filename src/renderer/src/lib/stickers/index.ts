import type { Clip } from '@shared/project'
import { getNum, getStr } from '@engine/properties'
import { STICKERS } from './art'
import { drawLottie } from './lottie'

/** Looks stickers up and draws them: built-in vector art, or an imported Lottie animation. */

export { STICKERS } from './art'
const byId = new Map(STICKERS.map((s) => [s.id, s]))
export const stickerById = (id: string | undefined) => byId.get(id ?? '')

/** Draws a sticker by id into a `size`×`size` square centred on the origin. `color` = null keeps its own colour. */
export function drawStickerArt(ctx: CanvasRenderingContext2D, id: string | undefined, t: number, size: number, color: string | null = null): void {
  if (id?.startsWith('lottie:')) {
    drawLottie(ctx, id.slice(7), t, size)
    return
  }
  const art = stickerById(id) ?? STICKERS[0]
  ctx.save()
  ctx.scale(size / 100, size / 100)
  art.draw(ctx, t, color ?? art.color)
  ctx.restore()
}

export function drawSticker(ctx: CanvasRenderingContext2D, clip: Clip, local: number, size: number): void {
  const color = getStr(clip, 'stickerColor')
  drawStickerArt(ctx, clip.glyph, (local * getNum(clip, 'stickerSpeed')) / 100, size, color.endsWith('00') && color.length === 9 ? null : color)
}
