import type { BlendMode, Clip, Sequence } from '@shared/project'
import { getBool, getNum, getStr } from '@engine/properties'
import { activeEffects, filterAmount, transitionAt } from '@engine/effects/applied'
import { gradeToCss } from '@engine/looks/grade'
import { lutGrade } from '@engine/looks/library'
import { animatedClip, drawCanvasLayer, clipGeometry, clipOpacity, mediaDrawable, PLACEHOLDER_COLOR, setMediaLibrary, assetOf, isMediaLayer, nestedFrame, takesColor, visibleClipsAt, type FrameOptions, type RawFrame } from './layers'
import type { PreviewRenderer } from './renderer'
import { maskOutline } from '@engine/mask'

/**
 * Canvas 2D preview compositor: the fallback for machines without WebGL2
 * (very old GPUs/drivers, or GPU acceleration turned off in Preferences).
 *
 * It places, animates and blends layers exactly like the WebGL compositor
 * (same geometry and drawing code in ./layers), but colour, filters and
 * effects use CSS filter approximations (effects without a sensible one are
 * left out), the picture tools (chroma key, stabilization, lens, Auto
 * Enhance) are skipped, every transition is a dissolve and quality is reduced — the
 * WebGL2 pipeline is the reference that the export uses.
 */

const BLEND_TO_CANVAS: Record<BlendMode, GlobalCompositeOperation> = {
  normal: 'source-over',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  add: 'lighter',
  darken: 'darken',
  lighten: 'lighten',
  difference: 'difference'
}

/** Decoded pixels (export) as something Canvas 2D can draw. */
function pictureOf(f: RawFrame): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = f.width
  c.height = f.height
  c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(f.data), f.width, f.height), 0, 0)
  return c
}

function cssFilterFor(clip: Clip): string {
  const brightness = 1 + (getNum(clip, 'brightness') + getNum(clip, 'exposure') * 0.8 + getNum(clip, 'whites') * 0.2 - getNum(clip, 'blacks') * 0.1) / 100
  const contrast = 1 + (getNum(clip, 'contrast') + getNum(clip, 'highlights') * 0.2 - getNum(clip, 'shadows') * 0.2) / 100
  const saturate = 1 + (getNum(clip, 'saturation') + getNum(clip, 'vibrance') * 0.5) / 100
  const temp = getNum(clip, 'temperature')
  const tint = getNum(clip, 'tint')
  const parts = [`brightness(${brightness.toFixed(3)})`, `contrast(${contrast.toFixed(3)})`, `saturate(${Math.max(0, saturate).toFixed(3)})`]
  if (temp > 0) parts.push(`sepia(${(temp / 250).toFixed(3)})`)
  if (temp < 0 || tint !== 0) parts.push(`hue-rotate(${(-temp * 0.25 + tint * 0.4).toFixed(1)}deg)`)
  const lut = lutGrade(getStr(clip, 'lut'))
  if (lut && getNum(clip, 'lutAmount') > 50) parts.push(gradeToCss(lut))
  for (const { fx, module } of activeEffects(clip)) {
    const css = module.kind === 'effect' ? module.css : filterAmount(clip, fx.presetId) > 0.5 ? gradeToCss(module.grade) : ''
    if (css) parts.push(css)
  }
  return parts.join(' ')
}

function drawClip(ctx: CanvasRenderingContext2D, clip: Clip, seq: Sequence, t: number, opts: FrameOptions, k: number, fade = 1) {
  const alpha = clipOpacity(clip) * fade
  if (alpha <= 0) return
  const uncropped = opts.uncropId === clip.id
  const g = clipGeometry(clip, seq, uncropped)

  ctx.save()
  ctx.globalAlpha = alpha
  ctx.globalCompositeOperation = BLEND_TO_CANVAS[getStr(clip, 'blendMode') as BlendMode] ?? 'source-over'
  if (getBool(clip, 'dropShadow')) {
    // Shadow offsets/blur are in canvas pixels (not transformed): scale from sequence pixels.
    const d = getNum(clip, 'shadowDistance') * k
    ctx.shadowColor = `rgba(0,0,0,${getNum(clip, 'shadowOpacity') / 100})`
    ctx.shadowBlur = getNum(clip, 'shadowBlur') * k
    ctx.shadowOffsetX = d
    ctx.shadowOffsetY = d
  }
  if (takesColor(clip)) ctx.filter = cssFilterFor(clip)

  // Masks: a hard-edged cut (feathering needs the GPU compositor).
  const full = clipGeometry(clip, seq, true)
  const outline = uncropped ? null : maskOutline(clip, full.w, full.h)
  if (outline) {
    ctx.save()
    ctx.translate(full.cx, full.cy)
    ctx.rotate(full.rotation)
    ctx.scale(full.scaleX, full.scaleY)
    ctx.beginPath()
    if (getBool(clip, 'maskInvert')) ctx.rect(-full.w, -full.h, full.w * 2, full.h * 2)
    outline.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.closePath()
    ctx.restore()
    ctx.clip('evenodd')
  }

  if (isMediaLayer(clip)) {
    const asset = assetOf(clip)!
    ctx.translate(g.cx, g.cy)
    ctx.rotate(g.rotation)
    ctx.scale(g.scaleX, g.scaleY)
    const c = g.src
    const d = asset.compound ? undefined : mediaDrawable(clip, asset, t, opts, (g.w / c.w) / (g.h / c.h))
    if (asset.compound) {
      const inner = nestedFrame(clip, asset.compound, t, opts)
      const res = asset.compound.resolution
      const cv = document.createElement('canvas')
      cv.width = Math.max(2, Math.round(res.width * Math.min(1, k)))
      cv.height = Math.max(2, Math.round(res.height * Math.min(1, k)))
      drawFrame(cv.getContext('2d')!, inner.seq, inner.t, inner.opts, true)
      ctx.drawImage(cv, c.x * cv.width, c.y * cv.height, c.w * cv.width, c.h * cv.height, -g.w / 2, -g.h / 2, g.w, g.h)
    } else if (d) ctx.drawImage('data' in d.source ? pictureOf(d.source) : d.source, d.sx + c.x * d.sw, d.sy + c.y * d.sh, c.w * d.sw, c.h * d.sh, -g.w / 2, -g.h / 2, g.w, g.h)
    else {
      ctx.fillStyle = PLACEHOLDER_COLOR
      ctx.fillRect(-g.w / 2, -g.h / 2, g.w, g.h)
    }
  } else {
    drawCanvasLayer(ctx, clip, seq, t, uncropped)
    // The vignette below is drawn in the (cropped) box.
    ctx.translate(g.cx, g.cy)
    ctx.rotate(g.rotation)
    ctx.scale(g.scaleX, g.scaleY)
  }
  ctx.filter = 'none'

  const vignette = takesColor(clip) ? getNum(clip, 'vignette') : 0
  if (vignette > 0) {
    ctx.shadowColor = 'transparent'
    const r = Math.hypot(g.w, g.h) / 2
    const vg = ctx.createRadialGradient(0, 0, r * (0.75 - vignette / 300), 0, 0, r)
    vg.addColorStop(0, 'rgba(0,0,0,0)')
    vg.addColorStop(1, `rgba(0,0,0,${vignette / 100})`)
    ctx.fillStyle = vg
    ctx.fillRect(-g.w / 2, -g.h / 2, g.w, g.h)
  }
  ctx.restore()
}

/** Renders the composite at time `t` into a canvas whose aspect matches the sequence. */
export function drawFrame(ctx: CanvasRenderingContext2D, seq: Sequence, t: number, opts: FrameOptions = { media: [], useProxies: true }, transparent = false): void {
  setMediaLibrary(opts.media)
  const { width, height } = ctx.canvas
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.globalAlpha = 1
  ctx.globalCompositeOperation = 'source-over'
  if (transparent) ctx.clearRect(0, 0, width, height)
  else {
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, width, height)
  }
  const k = width / seq.resolution.width
  ctx.scale(k, height / seq.resolution.height)
  // Bottom of the stack first.
  for (const clip of visibleClipsAt(seq, t, opts.hideId).reverse()) {
    const tr = transitionAt(seq, clip, t)
    if (tr?.beforeCut) {
      drawClip(ctx, clip, seq, t, opts, k)
      drawClip(ctx, animatedClip(tr.to, seq, t), seq, t, opts, k, tr.p)
      continue
    }
    if (tr?.from) drawClip(ctx, animatedClip(tr.from, seq, t), seq, t, opts, k)
    drawClip(ctx, clip, seq, t, opts, k, tr ? tr.p : 1)
  }
}

export class Canvas2DRenderer implements PreviewRenderer {
  readonly kind = 'canvas2d' as const
  private ctx: CanvasRenderingContext2D

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('Canvas 2D is unavailable')
    this.ctx = ctx
  }

  render(seq: Sequence, t: number, opts: FrameOptions): void {
    drawFrame(this.ctx, seq, t, opts)
  }

  capture(seq: Sequence, t: number, opts: FrameOptions, width: number, height: number): HTMLCanvasElement {
    const out = document.createElement('canvas')
    out.width = width
    out.height = height
    drawFrame(out.getContext('2d')!, seq, t, { ...opts, still: true })
    return out
  }

  dispose(): void {
    // Nothing to free: the canvas goes away with its element.
    void this.canvas
  }
}
