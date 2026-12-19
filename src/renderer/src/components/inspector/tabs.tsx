import type { ReactNode } from 'react'
import {
  ArrowDownUp,
  ArrowLeftRight,
  Circle,
  Heart,
  PenTool,
  RectangleHorizontal,
  Slash,
  Star,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignStart
} from 'lucide-react'
import type { Clip } from '@shared/project'
import { getProp, getStr, MASK_SHAPES, MOTION_ANIMATIONS, TEXT_ANIMATIONS, type PropKey } from '@engine/properties'
import { formatTimecode } from '@engine/timecode'
import { pictureEnd, stretchTo } from '@renderer/features/audio'
import { retryVariant, useVariants, variantKey } from '@renderer/lib/playback/audioVariants'
import { useEditor } from '@renderer/store/editorStore'
import { Button, FieldRow, NumberField, Section, Slider, Switch, Tip } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'
import { stickerById } from '@renderer/lib/stickers'
import { ColorField, Prop, useResetter, useToggle } from './Prop'
import { KeyframeEditor } from './KeyframeEditor'
import { EffectsSection } from './EffectsSection'
import { CutoutSections } from './CutoutTools'
import { KeyTools, MaskTools, StabilizationNote, TrackingSection } from './VideoTools'
import { SpeedRampSection } from './SpeedRamp'
import { chooseMask, setAutoEnhance } from '@renderer/features/picture'
import { CropSection, PanZoomSection } from './CropPanZoom'

function Note({ children }: { children: ReactNode }) {
  return <p className="px-3 pb-1 text-[11px] leading-snug text-fg-dim">{children}</p>
}

function ToggleButton({ active, onClick, label, children }: { active: boolean; onClick: () => void; label: string; children: ReactNode }) {
  return (
    <Tip label={label}>
      <button
        type="button"
        aria-pressed={active}
        aria-label={label}
        onClick={onClick}
        className={cn(
          'flex h-7 min-w-7 items-center justify-center gap-1 rounded border px-1.5 text-[12px] transition-colors',
          active ? 'border-accent bg-accent/15 text-accent' : 'border-line bg-panel-2 text-fg-muted hover:text-fg'
        )}
      >
        {children}
      </button>
    </Tip>
  )
}

export function TransformSection({ clip }: { clip: Clip }) {
  const setClipProp = useEditor((s) => s.setClipProp)
  const reset = useResetter(clip, ['posX', 'posY', 'scale', 'rotation', 'flipH', 'flipV'])
  return (
    <Section title="Transform" onReset={reset}>
      <Prop clip={clip} k="scale" />
      <Prop clip={clip} k="posX" />
      <Prop clip={clip} k="posY" />
      <Prop clip={clip} k="rotation" />
      <FieldRow label="Flip">
        <ToggleButton label="Flip horizontal" active={getProp(clip, 'flipH') === true} onClick={() => setClipProp(clip.id, 'flipH', getProp(clip, 'flipH') !== true)}>
          <ArrowLeftRight size={14} />
        </ToggleButton>
        <ToggleButton label="Flip vertical" active={getProp(clip, 'flipV') === true} onClick={() => setClipProp(clip.id, 'flipV', getProp(clip, 'flipV') !== true)}>
          <ArrowDownUp size={14} />
        </ToggleButton>
      </FieldRow>
    </Section>
  )
}

export function CompositingSection({ clip }: { clip: Clip }) {
  return (
    <Section title="Compositing" onReset={useResetter(clip, ['blendMode', 'opacity'])}>
      <Prop clip={clip} k="blendMode" />
      <Prop clip={clip} k="opacity" />
    </Section>
  )
}

const MASK_ICONS: Record<(typeof MASK_SHAPES)[number], ReactNode> = {
  none: <Slash size={14} />,
  rectangle: <RectangleHorizontal size={14} />,
  ellipse: <Circle size={14} />,
  star: <Star size={14} />,
  heart: <Heart size={14} />,
  pen: <PenTool size={14} />
}

export function VideoTab({ clip }: { clip: Clip }) {
  const setClipProp = useEditor((s) => s.setClipProp)
  const mask = getStr(clip, 'maskShape')
  const resetSticker = useResetter(clip, ['stickerColor', 'stickerSpeed'])
  const ownColor = getStr(clip, 'stickerColor')
  const stickerColor = ownColor.length === 9 && ownColor.endsWith('00') ? (stickerById(clip.glyph)?.color ?? '#FFFFFF') : ownColor
  return (
    <>
      {clip.kind === 'sticker' && (
        <Section title="Sticker" onReset={resetSticker}>
          {!clip.glyph?.startsWith('lottie:') && (
            <FieldRow label="Color">
              <ColorField value={stickerColor} onChange={(v) => setClipProp(clip.id, 'stickerColor', v.slice(0, 7))} />
            </FieldRow>
          )}
          <Prop clip={clip} k="stickerSpeed" keyframe={false} />
        </Section>
      )}
      <TransformSection clip={clip} />
      {(clip.kind === 'video' || clip.kind === 'image') && <CropSection clip={clip} />}
      {(clip.kind === 'video' || clip.kind === 'image') && <PanZoomSection clip={clip} />}
      <CompositingSection clip={clip} />
      <EffectsSection clip={clip} />
      {clip.kind === 'video' && <TrackingSection clip={clip} />}
      <Section title="Stabilization" defaultOpen={false} {...useToggle(clip, 'stabilization')}>
        <Prop clip={clip} k="stabilizationLevel" keyframe={false} />
        <StabilizationNote clip={clip} />
      </Section>
      <Section title="Lens Correction" defaultOpen={false} {...useToggle(clip, 'lensCorrection')}>
        <Prop clip={clip} k="lensModel" />
        <Prop clip={clip} k="lensLevel" keyframe={false} />
      </Section>
      <Section title="Drop Shadow" defaultOpen={false} {...useToggle(clip, 'dropShadow')}>
        <Prop clip={clip} k="shadowDistance" />
        <Prop clip={clip} k="shadowBlur" />
        <Prop clip={clip} k="shadowOpacity" />
      </Section>
      <Section title="Auto Enhance" defaultOpen={false} enabled={getProp(clip, 'autoEnhance') === true} onToggleEnabled={(v) => void setAutoEnhance(clip.id, v)}>
        <Prop clip={clip} k="enhanceAmount" keyframe={false} />
        <FieldRow label="Analysis">
          <Button onClick={() => void setAutoEnhance(clip.id, true, true)}>Analyze at Playhead</Button>
        </FieldRow>
      </Section>
      <Section title="Chroma Key" defaultOpen={false} {...useToggle(clip, 'chromaKey')}>
        <KeyTools clip={clip} />
        <Prop clip={clip} k="keyTolerance" />
        <Prop clip={clip} k="keyFeather" />
        <Prop clip={clip} k="keySpill" />
      </Section>
      <Section title="Mask" defaultOpen={false}>
        <FieldRow label="Shape">
          <div className="flex flex-wrap gap-1">
            {MASK_SHAPES.map((m) => (
              <ToggleButton key={m} label={m === 'pen' ? 'Pen / Bezier' : m.charAt(0).toUpperCase() + m.slice(1)} active={mask === m} onClick={() => chooseMask(clip.id, m)}>
                {MASK_ICONS[m]}
              </ToggleButton>
            ))}
          </div>
        </FieldRow>
        {mask !== 'none' && (
          <>
            <MaskTools clip={clip} />
            <Prop clip={clip} k="maskFeather" />
            <Prop clip={clip} k="maskInvert" />
          </>
        )}
      </Section>
      {clip.kind === 'video' && <CutoutSections clip={clip} />}
    </>
  )
}

/** Says what is happening while a denoised or pitch-shifted copy of the sound is made. */
function ProcessingNote({ clip }: { clip: Clip }) {
  const key = variantKey(clip)
  const state = useVariants((s) => (key ? s.map[key] : undefined))
  if (!key || state?.status === 'ready') return null
  if (state?.status === 'failed')
    return (
      <p className="border-b border-line-soft px-3 py-2 text-[11px] text-warn">
        The sound could not be processed, so the original plays. {state.error}{' '}
        <button className="text-accent hover:underline" onClick={() => retryVariant(key)}>
          Try again
        </button>
      </p>
    )
  return <p className="border-b border-line-soft px-3 py-2 text-[11px] text-fg-muted">Processing the sound… the original plays until it is ready.</p>
}

export function AudioTab({ clip }: { clip: Clip }) {
  const openDialog = useEditor((s) => s.openDialog)
  const end = useEditor((s) => pictureEnd(s.sequence))
  const resetPitch = useResetter(clip, ['pitch', 'keepPitch'])
  return (
    <>
      <Section title="Volume" onReset={useResetter(clip, ['volume', 'pan'])}>
        <Prop clip={clip} k="volume" />
        <Prop clip={clip} k="pan" />
      </Section>
      <Section title="Fade" onReset={useResetter(clip, ['fadeIn', 'fadeOut'])}>
        <Prop clip={clip} k="fadeIn" keyframe={false} />
        <Prop clip={clip} k="fadeOut" keyframe={false} />
      </Section>
      <ProcessingNote clip={clip} />
      <Section title="Pitch & Stretch" defaultOpen={false} onReset={resetPitch}>
        <Prop clip={clip} k="pitch" keyframe={false} />
        <Prop clip={clip} k="keepPitch" />
        {clip.ramp && <Note>With a speed ramp the pitch follows the speed.</Note>}
        {!clip.ramp && clip.speed !== 1 && (clip.speed < 0.25 || clip.speed > 4) && <Note>Outside ¼× to 4× the pitch always follows the speed.</Note>}
        <FieldRow label="Stretch">
          <Button disabled={end <= clip.start || Math.abs(clip.start + clip.duration - end) < 0.05} onClick={() => stretchTo(clip.id, end)}>
            Fit to End of Video
          </Button>
        </FieldRow>
      </Section>
      <Section title="AI Audio Denoise" defaultOpen={false} {...useToggle(clip, 'denoise')}>
        <Prop clip={clip} k="denoiseLevel" keyframe={false} />
      </Section>
      <Section title="Audio Ducking" defaultOpen={false} {...useToggle(clip, 'ducking')}>
        <Prop clip={clip} k="duckAmount" keyframe={false} />
        <Note>Turn this on for the voice: other tracks get quieter while it speaks, and come back in the pauses.</Note>
      </Section>
      <Section title="Equalizer & Voice">
        <Prop clip={clip} k="eqPreset" />
        <Prop clip={clip} k="voiceChanger" />
      </Section>
      <Section title="Tools">
        <div className="flex flex-wrap gap-1.5 px-3">
          <Button onClick={() => openDialog('silence')}>Remove Pauses…</Button>
          <Button onClick={() => openDialog('beats')}>Find Beats…</Button>
        </div>
      </Section>
    </>
  )
}

/** Maps a 0..1 slider to 0.1×..10× logarithmically so 1× sits in the middle. */
const sliderToSpeed = (p: number) => Math.round(Math.pow(10, p * 2 - 1) * 100) / 100
const speedToSlider = (s: number) => (Math.log10(Math.min(10, Math.max(0.1, s))) + 1) / 2

export function SpeedTab({ clip }: { clip: Clip }) {
  const setClipSpeed = useEditor((s) => s.setClipSpeed)
  const toggleReverse = useEditor((s) => s.toggleReverse)
  const fps = useEditor((s) => s.sequence.fps)
  return (
    <>
      <Section title="Uniform Speed">
        <div className="flex h-8 items-center gap-2 px-3">
          <span className="w-[92px] shrink-0 text-[12px] text-fg-muted">Speed</span>
          <Slider value={speedToSlider(clip.speed)} min={0} max={1} step={0.005} onChange={(p) => setClipSpeed(clip.id, sliderToSpeed(p))} label="Speed" />
          <NumberField value={Number(clip.speed.toFixed(2))} min={0.01} max={100} step={0.01} unit="×" onChange={(v) => setClipSpeed(clip.id, v)} label="Speed value" />
        </div>
        <FieldRow label="Duration">
          <span className="font-mono text-[12px] tabular-nums text-fg">{formatTimecode(clip.duration, fps)}</span>
        </FieldRow>
        <FieldRow label="Reverse">
          <Switch checked={clip.reversed} onChange={() => toggleReverse()} label="Reverse" />
        </FieldRow>
        <FieldRow label="Presets">
          <div className="flex flex-wrap gap-1">
            {[0.25, 0.5, 1, 2, 4].map((s) => (
              <ToggleButton key={s} label={`${s}×`} active={!clip.ramp && clip.speed === s} onClick={() => setClipSpeed(clip.id, s)}>
                {s}×
              </ToggleButton>
            ))}
          </div>
        </FieldRow>
      </Section>
      <SpeedRampSection clip={clip} />
      {clip.kind === 'video' && (
        <Section title="Slow Motion">
          <Prop clip={clip} k="slowMotion" />
          <Note>Creates the in-between pictures when a slowed-down clip has too few. Optical Flow moves them along with the motion.</Note>
        </Section>
      )}
    </>
  )
}

export function AnimationTab({ clip }: { clip: Clip }) {
  const setClipProp = useEditor((s) => s.setClipProp)
  const isTitle = clip.kind === 'title'
  const resetLoop = useResetter(clip, ['animLoop', 'loopSpeed', 'animUnit', 'textScroll'])
  const presets = isTitle ? TEXT_ANIMATIONS : MOTION_ANIMATIONS
  const inKey: PropKey = isTitle ? 'animIn' : 'motionIn'
  const outKey: PropKey = isTitle ? 'animOut' : 'motionOut'

  const grid = (k: PropKey) => (
    <div className="grid grid-cols-3 gap-1.5 px-3">
      {presets.map((p) => {
        const active = getStr(clip, k) === p
        return (
          <button
            key={p}
            onClick={() => setClipProp(clip.id, k, p)}
            className={cn(
              'flex h-12 items-center justify-center rounded border px-1 text-center text-[11px] transition-colors',
              active ? 'border-accent bg-accent/12 text-accent' : 'border-line bg-panel-2 text-fg-muted hover:border-accent/60 hover:text-fg'
            )}
          >
            {p}
          </button>
        )
      })}
    </div>
  )

  return (
    <>
      <KeyframeEditor clip={clip} />
      <Section title="In Animation">
        {grid(inKey)}
        {isTitle && <Prop clip={clip} k="animInTime" keyframe={false} label="Duration" />}
      </Section>
      <Section title="Out Animation">
        {grid(outKey)}
        {isTitle && <Prop clip={clip} k="animOutTime" keyframe={false} label="Duration" />}
      </Section>
      {isTitle && (
        <Section title="Loop & Motion" onReset={resetLoop}>
          <Prop clip={clip} k="animLoop" label="Loop" />
          <Prop clip={clip} k="loopSpeed" keyframe={false} label="Speed" />
          <Prop clip={clip} k="animUnit" />
          <Prop clip={clip} k="textScroll" />
        </Section>
      )}
    </>
  )
}

export function TextTab({ clip }: { clip: Clip }) {
  const setClipProp = useEditor((s) => s.setClipProp)
  const align = getStr(clip, 'textAlign')
  const flag = (k: PropKey) => getProp(clip, k) === true
  return (
    <>
      <Section title="Text">
        <div className="px-3 pb-2">
          <textarea
            value={getStr(clip, 'text')}
            onChange={(e) => setClipProp(clip.id, 'text', e.target.value)}
            rows={3}
            className="w-full resize-y rounded border border-line bg-panel-2 px-2 py-1.5 text-[13px] text-fg outline-none focus:border-accent"
          />
        </div>
        <Prop clip={clip} k="fontFamily" />
        <Prop clip={clip} k="fontSize" />
        <Prop clip={clip} k="textColor" />
        <FieldRow label="Style">
          <ToggleButton label="Bold" active={flag('bold')} onClick={() => setClipProp(clip.id, 'bold', !flag('bold'))}>
            <span className="font-bold">B</span>
          </ToggleButton>
          <ToggleButton label="Italic" active={flag('italic')} onClick={() => setClipProp(clip.id, 'italic', !flag('italic'))}>
            <span className="font-serif italic">I</span>
          </ToggleButton>
          <ToggleButton label="Underline" active={flag('underline')} onClick={() => setClipProp(clip.id, 'underline', !flag('underline'))}>
            <span className="underline">U</span>
          </ToggleButton>
          <span className="mx-1 h-5 w-px bg-line" />
          {(
            [
              ['left', TextAlignStart],
              ['center', TextAlignCenter],
              ['right', TextAlignEnd]
            ] as const
          ).map(([a, Icon]) => (
            <ToggleButton key={a} label={`Align ${a}`} active={align === a} onClick={() => setClipProp(clip.id, 'textAlign', a)}>
              <Icon size={14} />
            </ToggleButton>
          ))}
        </FieldRow>
        <Prop clip={clip} k="letterSpacing" />
        <Prop clip={clip} k="lineHeight" keyframe={false} />
        <Prop clip={clip} k="wrapWidth" keyframe={false} />
      </Section>
      <Section title="Gradient" defaultOpen={false} {...useToggle(clip, 'textGradient')}>
        <Prop clip={clip} k="textColor2" />
        <Prop clip={clip} k="gradientAngle" />
      </Section>
      <Section title="Second Line" defaultOpen={getProp(clip, 'subStyled') === true} {...useToggle(clip, 'subStyled')}>
        <Prop clip={clip} k="subSize" label="Size" />
        <Prop clip={clip} k="subColor" label="Color" />
      </Section>
      <Section title="Stroke" onReset={useResetter(clip, ['strokeWidth', 'strokeColor'])}>
        <Prop clip={clip} k="strokeWidth" />
        <Prop clip={clip} k="strokeColor" />
      </Section>
      <Section title="Shadow" defaultOpen={false} {...useToggle(clip, 'textShadow')}>
        <Prop clip={clip} k="textShadowColor" label="Color" />
        <Prop clip={clip} k="textShadowBlur" label="Blur" />
        <Prop clip={clip} k="textShadowDistance" label="Distance" />
        <Prop clip={clip} k="textShadowAngle" label="Angle" />
      </Section>
      <Section title="Glow" defaultOpen={false} onReset={useResetter(clip, ['glow', 'glowColor'])}>
        <Prop clip={clip} k="glow" />
        <Prop clip={clip} k="glowColor" />
      </Section>
      <Section title="Background Box" defaultOpen={false} {...useToggle(clip, 'bgBox')}>
        <Prop clip={clip} k="bgColor" />
        <Prop clip={clip} k="bgRadius" />
        <Prop clip={clip} k="bgPad" />
      </Section>
      <Section title="Decoration" defaultOpen={false} onReset={useResetter(clip, ['decor', 'decorColor', 'decorSize'])}>
        <Prop clip={clip} k="decor" label="Style" />
        <Prop clip={clip} k="decorColor" label="Color" />
        <Prop clip={clip} k="decorSize" />
      </Section>
      <Section title="Text on a Path" defaultOpen={false} onReset={useResetter(clip, ['textPath', 'pathBend'])}>
        <Prop clip={clip} k="textPath" />
        {getStr(clip, 'textPath') !== 'None' && getStr(clip, 'textPath') !== 'Circle' && <Prop clip={clip} k="pathBend" />}
      </Section>
      <Section title="Karaoke" defaultOpen={false} {...useToggle(clip, 'karaoke')}>
        <Prop clip={clip} k="karaokeColor" />
        <Note>Words light up one after another, following the speech timing when captions were made automatically.</Note>
      </Section>
      <EffectsSection clip={clip} />
      <TransformSection clip={clip} />
      <CompositingSection clip={clip} />
    </>
  )
}

export function ProjectInfo() {
  const sequence = useEditor((s) => s.sequence)
  const projectName = useEditor((s) => s.projectName)
  const openDialog = useEditor((s) => s.openDialog)
  const rows: [string, string][] = [
    ['Project', projectName],
    ['Sequence', sequence.name],
    ['Resolution', `${sequence.resolution.width} × ${sequence.resolution.height}`],
    ['Aspect Ratio', sequence.aspect === 'custom' ? 'Custom' : sequence.aspect],
    ['Frame Rate', `${sequence.fps} fps`],
    ['Tracks', `${sequence.tracks.filter((t) => t.kind === 'video').length} video · ${sequence.tracks.filter((t) => t.kind === 'audio').length} audio`],
    ['Clips', String(sequence.clips.length)]
  ]
  return (
    <div className="flex flex-col">
      <Section title="Project Settings">
        {rows.map(([k, v]) => (
          <FieldRow key={k} label={k}>
            <span className="truncate text-[12px] text-fg">{v}</span>
          </FieldRow>
        ))}
        <div className="px-3 pt-2">
          <Button variant="secondary" onClick={() => openDialog('preferences')} className="w-full">
            Preferences…
          </Button>
        </div>
      </Section>
      <p className="px-4 py-6 text-center text-[12px] leading-relaxed text-fg-dim">
        Select a clip on the timeline or in the player
        <br />
        to edit its properties here.
      </p>
    </div>
  )
}
