import { useEffect, useMemo, useRef, useState } from 'react'
import type { Clip } from '@shared/project'
import { seededRandom } from '@engine/ids'
import { getNum, getStr } from '@engine/properties'
import { titleTemplate } from '@engine/text/templates'
import { drawStickerArt } from '@renderer/lib/stickers'
import { drawTitle, titleLayout } from '@renderer/lib/textEngine'
import type { LibraryItem } from '@renderer/lib/library'
import { makeClip } from '@renderer/lib/clips'
import { drawStock } from '@renderer/lib/stock'
import { buildTemplate, projectTemplate } from '@renderer/lib/templates'
import { drawCanvasLayer, visibleClipsAt } from '@renderer/components/preview/layers'
import { useEditor } from '@renderer/store/editorStore'
import { THUMB_SIZE, usePresetThumb } from './presetThumbs'

/** A small decorative waveform (the same one for the same seed) marking sound. */
export function MiniWave({ seed, bars = 36, className, color = 'currentColor' }: { seed: number; bars?: number; className?: string; color?: string }) {
  const path = useMemo(() => {
    const rand = seededRandom(seed)
    let d = ''
    for (let i = 0; i < bars; i++) {
      const env = 0.35 + 0.65 * Math.sin((i / bars) * Math.PI)
      const h = Math.max(0.08, rand() * env) * 40
      d += `M${i * 4 + 1} ${50 - h / 2}v${h}`
    }
    return d
  }, [seed, bars])
  return (
    <svg viewBox={`0 0 ${bars * 4} 50`} preserveAspectRatio="none" className={className}>
      <path d={path} stroke={color} strokeWidth="2.2" strokeLinecap="round" />
    </svg>
  )
}

/**
 * Title, sticker, stock and template cards drawn by the same code as the preview. At rest they
 * show a settled moment; hovering plays the animation.
 */
function DrawnThumb({ item }: { item: LibraryItem }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [hovered, setHovered] = useState(false)
  const ready = useEditor((s) => (item.glyph?.startsWith('lottie:') ? s.importedStickers.length : 0))
  useEffect(() => {
    const ctx = ref.current?.getContext('2d')
    if (!ctx) return
    const { width: W, height: H } = THUMB_SIZE
    const paint = (t: number) => {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, W, H)
      if (item.kind === 'template') return drawTemplateCard(ctx, item.presetId!, t, W, H)
      if (item.glyph?.startsWith('stock:')) return void drawStock(ctx, item.glyph.slice(6), t, W, H)
      ctx.translate(W / 2, H / 2)
      if (item.kind === 'sticker') drawStickerArt(ctx, item.glyph, t, 100)
      else drawTitleCard(ctx, item.presetId!, t, W, H)
    }
    // At rest: after the In animation, before the Out animation.
    const rest = item.kind === 'sticker' ? 0.9 : item.kind === 'template' ? restOf(item.presetId!) : (item.duration ?? 4) * 0.45
    if (!hovered) {
      paint(rest)
      return
    }
    const t0 = performance.now()
    const length = item.kind === 'sticker' ? Infinity : (item.duration ?? 4)
    let raf = requestAnimationFrame(function tick() {
      paint(((performance.now() - t0) / 1000) % length)
      raf = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(raf)
  }, [item, hovered, ready])
  return (
    <div
      className={item.kind === 'sticker' ? 'checker absolute inset-0' : 'absolute inset-0 bg-gradient-to-br from-[#33415c] to-[#14141a]'}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
    >
      <canvas ref={ref} {...THUMB_SIZE} data-preset={item.presetId ?? item.glyph} className="absolute inset-0 h-full w-full" />
    </div>
  )
}

const SAMPLES = ['sunset-sea', 'rolling-hills', 'skyline-at-night', 'falling-snow', 'city-bokeh', 'night-sky']
/** Two thirds into the first title: its text has arrived and not yet left. */
const restOf = (id: string): number => {
  const template = projectTemplate(id)
  const title = template && buildTemplate(template).clips.filter((c) => c.kind === 'title').sort((a, b) => a.start - b.start)[0]
  return title ? title.start + title.duration * 0.66 : 1.2
}
const cardTemplates = new Map<string, ReturnType<typeof buildTemplate>>()
/** The template's own timeline, drawn small: places, backgrounds and titles at their times. */
function drawTemplateCard(ctx: CanvasRenderingContext2D, id: string, t: number, W: number, H: number): void {
  const template = projectTemplate(id)
  if (!template) return
  let seq = cardTemplates.get(id)
  if (!seq) {
    seq = buildTemplate(template)
    // Sample pictures in the places, as it will look with the user's own.
    seq.clips = seq.clips.map((c) => (c.placeholder === undefined ? c : { ...c, kind: 'video', placeholder: undefined, glyph: `stock:${SAMPLES[(c.placeholder - 1 + id.length) % SAMPLES.length]}` }))
  }
  cardTemplates.set(id, seq)
  const { width, height } = seq.resolution
  const k = Math.min(W / width, H / height)
  ctx.translate((W - width * k) / 2, (H - height * k) / 2)
  ctx.scale(k, k)
  ctx.beginPath()
  ctx.rect(0, 0, width, height)
  ctx.clip()
  for (const c of visibleClipsAt(seq, t).reverse()) drawCanvasLayer(ctx, c, seq, t)
}

const cardClips = new Map<string, Clip>()
/** Draws a template centred and zoomed so its text is readable on a card. */
function drawTitleCard(ctx: CanvasRenderingContext2D, id: string, t: number, W: number, H: number): void {
  let clip = cardClips.get(id)
  const template = titleTemplate(id)
  if (!template) return
  if (!clip) {
    clip = makeClip({ trackId: '', kind: 'title', name: template.name, start: 0, duration: template.duration, props: { ...template.props, posX: 0, posY: 0 } as Clip['props'] })
    cardClips.set(id, clip)
  }
  const l = titleLayout(clip, 1920)
  const scrolling = getStr(clip, 'textScroll') !== 'None'
  const k = scrolling ? W / 1100 : Math.min((W * 0.84) / l.w, (H * 0.7) / l.h, 0.5)
  ctx.scale(k, k)
  ctx.rotate((getNum(clip, 'rotation') * Math.PI) / 180)
  if (scrolling) drawTitle(ctx, clip, t, W / k, H / k)
  else drawTitle(ctx, clip, t, 1920, 1080)
}

/** An effect, transition or filter rendered by its own shader; plays while the card is hovered. */
function PresetThumb({ item }: { item: LibraryItem }) {
  const [hovered, setHovered] = useState(false)
  const ref = usePresetThumb(item.kind, item.presetId, hovered)
  return <canvas ref={ref} {...THUMB_SIZE} data-preset={item.presetId} className="absolute inset-0 h-full w-full" onPointerEnter={() => setHovered(true)} onPointerLeave={() => setHovered(false)} />
}

/** The 16:9 thumbnail for a library card; each kind gets its own hover animation. */
export function LibraryThumb({ item }: { item: LibraryItem }) {
  switch (item.kind) {
    case 'video':
    case 'image':
      return <DrawnThumb item={item} />
    case 'transition':
    case 'effect':
    case 'filter':
      return <PresetThumb item={item} />
    case 'title':
    case 'sticker':
    case 'template':
      return <DrawnThumb item={item} />
    case 'audio':
      return (
        <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#1d3a31] to-[#152320]">
          <MiniWave seed={item.hue * 97 + item.name.length} className="h-9 w-[80%] text-[#4fd6a0]" />
        </div>
      )
    case 'ai':
      return null
  }
}
