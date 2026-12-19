import { memo, useMemo } from 'react'
import { ContextMenu } from 'radix-ui'
import { Boxes, Diamond, FileQuestion, Image, ImagePlus, Rewind, Sticker, Type, VolumeX } from 'lucide-react'
import type { Clip, MediaAsset, Track } from '@shared/project'
import { getNum } from '@engine/properties'
import { sourceAt } from '@engine/speed'
import { keyframeTimes } from '@engine/keyframes'
import { selectActiveItem, useEditor } from '@renderer/store/editorStore'
import { menuContentClass, menuItemClass, menuSeparatorClass, Shortcut } from '@renderer/components/ui/primitives'
import { drawStock } from '@renderer/lib/stock'
import { cn } from '@renderer/lib/cn'
import { PeaksWave } from '@renderer/components/media/PeaksWave'
import { createCompound, openCompound, ungroupCompound } from '@renderer/features/compound'
import { startTracking } from '@renderer/features/tracking'
import { EffectChips, EffectsMenu } from './EffectChips'
import { pressClip, type GestureKind } from './clipGesture'
import { useDropTarget } from './dropTarget'

/** At most this many thumbnail tiles per clip, however long or zoomed in it is. */
const MAX_TILES = 150

/** Source-time span shown by a clip: [from, to] in seconds of the media file. */
function sourceSpan(clip: Clip): { from: number; to: number } {
  return { from: clip.sourceIn, to: clip.sourceIn + clip.duration * clip.speed }
}

/** Real thumbnails from the media's filmstrip; each tile shows the frame at its timeline position. */
function Filmstrip({ clip, asset, width, height }: { clip: Clip; asset: MediaAsset; width: number; height: number }) {
  const fs = asset.filmstrip!
  const tileH = Math.max(8, height - 16)
  const tileW = tileH * (fs.tileWidth / fs.tileHeight)
  const stride = Math.max(tileW, width / MAX_TILES)
  const count = Math.max(1, Math.ceil(width / stride))
  const dur = Math.max(asset.duration, 0.001)
  const tiles = []
  for (let i = 0; i < count; i++) {
    const f = (i * stride + tileW / 2) / Math.max(width, 1)
    const t = sourceAt(clip, f * clip.duration)
    const idx = Math.min(fs.frames - 1, Math.max(0, Math.floor((t / dur) * fs.frames)))
    tiles.push(
      <div
        key={i}
        className="absolute bottom-0 top-0"
        style={{
          left: i * stride,
          width: tileW,
          backgroundImage: `url("${fs.url}")`,
          backgroundSize: `${fs.frames * tileW}px ${tileH}px`,
          backgroundPosition: `${-idx * tileW}px 0`
        }}
      />
    )
  }
  return <div className="absolute inset-x-0 bottom-0 top-4 overflow-hidden bg-black/50 opacity-95">{tiles}</div>
}

const KIND_BG: Record<Clip['kind'], string> = {
  video: 'bg-clip-video',
  image: 'bg-clip-image',
  audio: 'bg-clip-audio',
  title: 'bg-clip-title',
  sticker: 'bg-clip-sticker'
}

const stockTiles = new Map<string, string>()
/** A small picture of a stock background, drawn once. */
function stockTile(glyph: string): string {
  let url = stockTiles.get(glyph)
  if (url === undefined) {
    const c = document.createElement('canvas')
    c.width = 128
    c.height = 72
    url = drawStock(c.getContext('2d')!, glyph.slice(6), 3, 128, 72) ? c.toDataURL('image/jpeg', 0.85) : ''
    stockTiles.set(glyph, url)
  }
  return url
}

function ClipBody({ clip, asset, width, height }: { clip: Clip; asset: MediaAsset | undefined; width: number; height: number }) {
  if (asset?.missing || clip.placeholder !== undefined) {
    const Icon = asset?.missing ? FileQuestion : ImagePlus
    return (
      <div className={cn('absolute inset-x-0 bottom-0 top-4 flex items-center gap-1.5 overflow-hidden px-2 text-[11px]', asset?.missing ? 'bg-[#4a2a2a] text-[#ffd0a0]' : 'border border-dashed border-white/40 bg-black/25 text-white/80')}>
        <Icon size={14} className="shrink-0" />
        <span className="truncate">{asset?.missing ? 'Media missing' : 'Drop a picture or video here'}</span>
      </div>
    )
  }
  if (clip.kind === 'audio') {
    const fadeIn = getNum(clip, 'fadeIn')
    const fadeOut = getNum(clip, 'fadeOut')
    const pxPerSec = width / clip.duration
    const span = sourceSpan(clip)
    return (
      <>
        {asset?.waveform ? (
          <PeaksWave
            url={asset.waveform.url}
            peaksPerSecond={asset.waveform.peaksPerSecond}
            from={span.from}
            to={span.to}
            reversed={clip.reversed && !clip.ramp}
            at={clip.ramp ? (p) => sourceAt(clip, p * clip.duration) : undefined}
            points={Math.min(1500, Math.max(16, Math.round(width / 2)))}
            className="absolute inset-x-0 bottom-0 top-4 h-[calc(100%-16px)] w-full"
            fill={clip.muted ? 'rgba(255,255,255,0.25)' : 'rgba(150,240,200,0.8)'}
          />
        ) : null}
        {(fadeIn > 0 || fadeOut > 0) && (
          <svg className="pointer-events-none absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox={`0 0 ${width} ${height}`}>
            {fadeIn > 0 && <path d={`M0 ${height} L0 0 L${fadeIn * pxPerSec} 0 Z`} fill="rgba(0,0,0,0.35)" />}
            {fadeOut > 0 && <path d={`M${width} ${height} L${width} 0 L${width - fadeOut * pxPerSec} 0 Z`} fill="rgba(0,0,0,0.35)" />}
          </svg>
        )}
      </>
    )
  }
  if (clip.kind === 'video' && asset?.filmstrip) return <Filmstrip clip={clip} asset={asset} width={width} height={height} />
  if ((clip.kind === 'image' || clip.kind === 'video') && (asset?.path || asset?.compound)) {
    // Stills (or video still generating its filmstrip): repeat the poster.
    const src = asset.thumbUrl
    const tileW = Math.max(24, (height - 16) * ((asset.width ?? 16) / (asset.height ?? 9)))
    return (
      <div
        className="absolute inset-x-0 bottom-0 top-4 bg-black/40 opacity-95"
        style={src ? { backgroundImage: `url("${src}")`, backgroundSize: `${tileW}px 100%`, backgroundRepeat: 'repeat-x' } : undefined}
      />
    )
  }
  if (clip.kind === 'video' || clip.kind === 'image') {
    // Thumbnail strip: one tile per frame-width of track height.
    const tileW = Math.max(24, (height - 16) * (16 / 9))
    return (
      <div
        className="absolute inset-x-0 bottom-0 top-4 opacity-90"
        style={{
          backgroundImage: `linear-gradient(90deg, rgba(0,0,0,0.45) 0 1px, transparent 1px)${clip.glyph ? `, url("${stockTile(clip.glyph)}")` : ''}`,
          backgroundSize: `${tileW}px 100%, ${tileW}px 100%`
        }}
      />
    )
  }
  const Icon = clip.kind === 'title' ? Type : Sticker
  return (
    <div className="absolute inset-x-0 bottom-0 top-4 flex items-center gap-1.5 overflow-hidden px-2 text-white/80">
      <Icon size={14} className="shrink-0" />
      <span className="truncate text-[11px]">{clip.kind === 'title' ? String(clip.props.text ?? clip.name) : clip.name}</span>
    </div>
  )
}

interface ClipViewProps {
  clip: Clip
  track: Track
  pxPerSec: number
  height: number
  selected: boolean
}

export const ClipView = memo(function ClipView({ clip, track, pxPerSec, height, selected }: ClipViewProps) {
  const drop = useDropTarget((s) => (s.target?.clipId === clip.id ? s.target : null))
  const item = useEditor((s) => (selected && s.selectedItem?.clipId === clip.id ? selectActiveItem(s) : null))
  const hasClipboard = useEditor((s) => s.clipboard.length > 0)
  const asset = useEditor((s) => (clip.mediaId ? s.media.find((m) => m.id === clip.mediaId) : undefined))
  const a = useEditor.getState()
  const left = clip.start * pxPerSec
  const width = Math.max(2, clip.duration * pxPerSec)
  const showText = width > 46
  const kfTimes = useMemo(() => keyframeTimes(clip), [clip])
  const animatedCount = Object.values(clip.keyframes).filter((k) => k.length > 0).length

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button === 2) {
      // Right-click keeps an existing multi-selection, otherwise selects this clip.
      if (!selected) a.selectClip(clip.id)
      else if (item) a.selectItem(null)
      e.stopPropagation()
      return
    }
    if (e.button !== 0) return
    e.stopPropagation()
    const mode = e.shiftKey ? 'add' : e.ctrlKey || e.metaKey ? 'toggle' : 'replace'
    // Pressing an unselected clip selects it at once so the drag moves it.
    // Pressing a selected clip keeps the selection (to drag it all); a plain click then narrows it.
    if (!selected) a.selectClip(clip.id, mode === 'toggle' ? 'add' : mode)
    if (track.locked) return
    const zone = (e.target as HTMLElement).closest<HTMLElement>('[data-zone]')?.dataset.zone
    let kind: GestureKind = 'move'
    if (zone === 'left') kind = e.altKey ? 'roll-left' : 'trim-left'
    else if (zone === 'right') kind = e.altKey ? 'roll-right' : 'trim-right'
    else if (e.altKey && (clip.kind === 'video' || clip.kind === 'audio')) kind = 'slip'
    const wasSelected = selected
    pressClip(e, clip, kind, () => {
      if (wasSelected) useEditor.getState().selectClip(clip.id, mode)
    })
  }

  const body = (
    <div
      data-clip-id={clip.id}
      data-start={clip.start.toFixed(4)}
      data-duration={clip.duration.toFixed(4)}
      data-source-in={clip.sourceIn.toFixed(4)}
      data-track={clip.trackId}
      data-kind={clip.kind}
      aria-label={`${clip.name}, ${clip.kind} clip`}
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        if (!asset?.compound) return
        e.stopPropagation()
        openCompound(asset.id)
      }}
      // Keep the lane's own context menu (Delete Gap…) from opening under a clip menu.
      onContextMenu={(e) => e.stopPropagation()}
      className={cn(
        'group absolute bottom-[2px] top-[2px] cursor-grab overflow-hidden rounded-[5px] border text-white shadow-sm',
        KIND_BG[clip.kind],
        selected ? 'z-[2] border-transparent ring-2 ring-accent' : 'border-black/30 hover:brightness-110',
        drop?.kind === 'effect' && 'z-[2] ring-2 ring-[#ffd166]',
        track.locked && 'opacity-60',
        track.hidden && clip.kind !== 'audio' && 'opacity-40',
        (clip.muted || track.muted) && clip.kind === 'audio' && 'saturate-0'
      )}
      style={{ left, width }}
    >
      <ClipBody clip={clip} asset={asset} width={width} height={height - 4} />

      {/* Header row: name + badges */}
      <div className="absolute inset-x-0 top-0 flex h-4 items-center gap-1 bg-black/35 px-1.5 text-[10px] leading-none">
        {clip.kind === 'image' && <Image size={10} className="shrink-0 opacity-80" />}
        {showText && <span className="truncate font-medium">{clip.name}</span>}
        <span className="ml-auto flex shrink-0 items-center gap-0.5">
          {asset?.compound && <Boxes size={10} className="text-white/90" />}
          {(clip.speed !== 1 || clip.ramp) && (
            <span className="rounded-sm bg-[#ffd166] px-0.5 font-bold text-black" title={clip.ramp ? 'Speed ramp (average speed)' : 'Speed'}>
              {clip.ramp && '~'}
              {Number(clip.speed.toFixed(2))}×
            </span>
          )}
          {clip.reversed && <Rewind size={10} className="text-[#ffd166]" />}
          {animatedCount > 0 && (
            <span className="flex items-center gap-px text-accent" title={`${animatedCount} animated ${animatedCount === 1 ? 'property' : 'properties'}`}>
              <Diamond size={9} className="fill-accent" />
              {animatedCount > 1 && animatedCount}
            </span>
          )}
          {clip.muted && <VolumeX size={10} className="text-danger" />}
        </span>
      </div>

      {/* Keyframe dots: one per keyframe time (any property). Click one to jump there. */}
      {kfTimes.length > 0 && width > 24 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0.5 h-2" data-keyframe-dots={kfTimes.length}>
          {kfTimes.map((t) => (
            <span
              key={t}
              title={`Keyframe at ${t.toFixed(2)}s — click to jump`}
              onPointerDown={(e) => {
                e.stopPropagation()
                a.selectClip(clip.id)
                a.seek(clip.start + Math.min(t, clip.duration - 1 / useEditor.getState().sequence.fps))
              }}
              className="pointer-events-auto absolute top-0 h-2 w-2 -translate-x-1/2 rotate-45 cursor-pointer border border-black/50 bg-white hover:bg-accent"
              style={{ left: Math.min(width - 4, Math.max(4, t * pxPerSec)) }}
            />
          ))}
        </div>
      )}

      <EffectChips clip={clip} width={width} active={item?.kind === 'effect' ? item.presetId : null} locked={track.locked} />

      {drop?.kind === 'effect' && (
        <div data-drop-label className="pointer-events-none absolute inset-0 z-[4] flex items-center justify-center bg-[#ffd166]/25">
          <span className="truncate rounded bg-black/80 px-1.5 py-0.5 text-[11px] font-medium text-[#ffd166]">{drop.label}</span>
        </div>
      )}

      {/* Trim zones: drag to trim, Alt+drag to roll the cut with the neighbouring clip. */}
      {!track.locked && (
        <>
          <span
            data-zone="left"
            title="Drag to trim · Alt+drag to roll"
            className={cn('absolute bottom-0 left-0 top-0 z-[3] cursor-ew-resize rounded-l', width < 24 ? 'w-1' : 'w-1.5', selected ? 'bg-accent' : 'hover:bg-white/60')}
          />
          <span
            data-zone="right"
            title="Drag to trim · Alt+drag to roll"
            className={cn('absolute bottom-0 right-0 top-0 z-[3] cursor-ew-resize rounded-r', width < 24 ? 'w-1' : 'w-1.5', selected ? 'bg-accent' : 'hover:bg-white/60')}
          />
        </>
      )}
    </div>
  )

  if (track.locked) return body

  const isVisual = clip.kind !== 'audio'
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{body}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuContentClass}>
          <ContextMenu.Item className={menuItemClass} onSelect={a.cutSelection}>
            Cut<Shortcut action="cut" />
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={a.copySelection}>
            Copy<Shortcut action="copy" />
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={a.paste} disabled={!hasClipboard}>
            Paste<Shortcut action="paste" />
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.deleteSelected(false)}>
            Delete<Shortcut action="delete" />
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.deleteSelected(true)}>
            Ripple Delete<Shortcut action="rippleDelete" />
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={a.splitAtPlayhead}>
            Split<Shortcut action="split" />
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.openInspectorTab('speed')}>
            Speed…
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={a.toggleReverse}>
            {clip.reversed ? 'Unreverse' : 'Reverse'}
          </ContextMenu.Item>
          {clip.kind === 'video' && (
            <>
              <ContextMenu.Item className={menuItemClass} onSelect={a.freezeFrame}>
                Freeze Frame
              </ContextMenu.Item>
              <ContextMenu.Item className={menuItemClass} onSelect={a.detachAudio}>
                Detach Audio
              </ContextMenu.Item>
            </>
          )}
          <ContextMenu.Item className={menuItemClass} onSelect={a.toggleClipMute}>
            {clip.muted ? 'Unmute' : 'Mute'}
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          {clip.effects.length > 0 && <EffectsMenu clip={clip} />}
          {isVisual && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => {
                a.selectClip(clip.id)
                a.setInspectorTab('color')
              }}
            >
              Color Match…
            </ContextMenu.Item>
          )}
          {clip.kind === 'video' && asset?.url && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => {
                a.selectClip(clip.id)
                a.setInspectorTab('video')
                startTracking(clip.id)
              }}
            >
              Track an Object…
            </ContextMenu.Item>
          )}
          {isVisual && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => a.openDialog('split')}>
              Split Screen…
            </ContextMenu.Item>
          )}
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={createCompound}>
            Create Compound Clip
          </ContextMenu.Item>
          {asset?.compound && (
            <>
              <ContextMenu.Item className={menuItemClass} onSelect={() => openCompound(asset.id)}>
                Open Compound Clip
              </ContextMenu.Item>
              <ContextMenu.Item className={menuItemClass} onSelect={() => ungroupCompound(clip.id)}>
                Separate Compound Clip
              </ContextMenu.Item>
            </>
          )}
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.selectClip(clip.id)}>
            Show Properties
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
})
