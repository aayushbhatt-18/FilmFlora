import { useState } from 'react'
import { Crosshair, Eye, Pipette } from 'lucide-react'
import type { Clip } from '@shared/project'
import { getBool, getStr } from '@engine/properties'
import { attachable, attachToTrack, clearTracking, hideTracked, startTracking } from '@renderer/features/tracking'
import { pickKeyColor, redrawPen } from '@renderer/features/picture'
import { motionState, retryStabilization, useMotion } from '@renderer/lib/playback/stabilizer'
import { useEditor } from '@renderer/store/editorStore'
import { Button, FieldRow, Section, SelectField, Switch } from '@renderer/components/ui/primitives'
import { ColorField, Prop } from './Prop'

const note = 'px-3 pb-1 text-[11px] leading-snug text-fg-dim'

/** What the stabilizer is doing with this clip. */
export function StabilizationNote({ clip }: { clip: Clip }) {
  useMotion((s) => s.map[clip.mediaId ?? ''])
  const asset = useEditor((s) => s.media.find((m) => m.id === clip.mediaId))
  if (clip.kind !== 'video' || !asset?.url) return <p className={note}>Stabilization works on imported video clips.</p>
  if (!getBool(clip, 'stabilization')) return null
  const e = motionState(clip, asset)
  if (e?.status === 'failed')
    return (
      <p className={note}>
        The clip could not be analyzed. {e.error}{' '}
        <button className="text-accent hover:underline" onClick={() => retryStabilization(clip, asset)}>
          Try again
        </button>
      </p>
    )
  return <p className={note}>{e?.status === 'ready' ? 'Higher levels are steadier but zoom in more.' : 'Analyzing the camera movement… the clip is steadied when this is done.'}</p>
}

export function KeyTools({ clip }: { clip: Clip }) {
  const setClipProp = useEditor((s) => s.setClipProp)
  const picking = useEditor((s) => s.playerTool?.kind === 'key' && s.playerTool.clipId === clip.id)
  const matte = useEditor((s) => s.matteId === clip.id)
  const setMatte = useEditor((s) => s.setMatte)
  const setTool = useEditor((s) => s.setPlayerTool)
  return (
    <>
      <FieldRow label="Key Color">
        <div className="flex items-center gap-2">
          <ColorField value={getStr(clip, 'keyColor')} onChange={(v) => setClipProp(clip.id, 'keyColor', v)} />
          <Button aria-pressed={picking} className={picking ? 'text-accent' : ''} onClick={() => (picking ? setTool(null) : pickKeyColor(clip.id))}>
            <Pipette size={13} /> Pick
          </Button>
        </div>
      </FieldRow>
      <FieldRow label="Show Alpha">
        <div className="flex items-center gap-2">
          <Switch checked={matte} onChange={(v) => setMatte(v ? clip.id : null)} label="Show Alpha" />
          <Eye size={13} className="text-fg-dim" />
        </div>
      </FieldRow>
    </>
  )
}

export function MaskTools({ clip }: { clip: Clip }) {
  const editing = useEditor((s) => s.playerTool?.kind === 'mask' && s.playerTool.clipId === clip.id)
  const setTool = useEditor((s) => s.setPlayerTool)
  const shape = getStr(clip, 'maskShape')
  return (
    <>
      <FieldRow label="Edit">
        <div className="flex gap-1.5">
          <Button aria-pressed={editing} className={editing ? 'text-accent' : ''} onClick={() => setTool(editing ? null : { kind: 'mask', clipId: clip.id })}>
            {editing ? 'Done' : 'Edit in Player'}
          </Button>
          {shape === 'pen' && <Button onClick={() => redrawPen(clip.id)}>Draw Again</Button>}
        </div>
      </FieldRow>
      <Prop clip={clip} k="maskX" />
      <Prop clip={clip} k="maskY" />
      <Prop clip={clip} k="maskW" />
      <Prop clip={clip} k="maskH" />
      <Prop clip={clip} k="maskRot" />
      {shape === 'rectangle' && <Prop clip={clip} k="maskRound" />}
    </>
  )
}

export function TrackingSection({ clip }: { clip: Clip }) {
  const seq = useEditor((s) => s.sequence)
  const tool = useEditor((s) => s.playerTool?.kind === 'track' && s.playerTool.clipId === clip.id)
  const setTool = useEditor((s) => s.setPlayerTool)
  const targets = clip.track ? attachable(seq, clip) : []
  const [target, setTarget] = useState('')
  const [scale, setScale] = useState(true)
  const [rotation, setRotation] = useState(false)
  const [center, setCenter] = useState(true)
  const chosen = targets.find((t) => t.id === target) ?? targets[0]
  return (
    <Section title="Motion Tracking" defaultOpen={!!clip.track}>
      <FieldRow label="Object">
        <div className="flex gap-1.5">
          <Button onClick={() => (tool ? setTool(null) : startTracking(clip.id))}>
            <Crosshair size={13} /> {tool ? 'Cancel' : clip.track ? 'Track Again…' : 'Track an Object…'}
          </Button>
          {clip.track && !tool && (
            <Button variant="ghost" onClick={() => clearTracking(clip.id)}>
              Remove
            </Button>
          )}
        </div>
      </FieldRow>
      {clip.track && (
        <>
          <FieldRow label="Hide Object">
            <div className="flex gap-1.5">
              <Button onClick={() => hideTracked(clip.id, 'blur')}>Blur</Button>
              <Button onClick={() => hideTracked(clip.id, 'mosaic')}>Pixelate</Button>
            </div>
          </FieldRow>
          {chosen ? (
            <>
              <FieldRow label="Attach Clip">
                <SelectField className="w-full" value={chosen.id} options={targets.map((t) => t.id)} format={(id) => targets.find((t) => t.id === id)?.name ?? ''} onChange={setTarget} />
              </FieldRow>
              <FieldRow label="Place on Object">
                <Switch checked={center} onChange={setCenter} label="Place on Object" />
              </FieldRow>
              <FieldRow label="Follow Size">
                <Switch checked={scale} onChange={setScale} label="Follow Size" />
              </FieldRow>
              <FieldRow label="Follow Rotation">
                <Switch checked={rotation} onChange={setRotation} label="Follow Rotation" />
              </FieldRow>
              <FieldRow label="">
                <Button variant="primary" onClick={() => attachToTrack(clip.id, chosen.id, { scale, rotation, center })}>
                  Attach
                </Button>
              </FieldRow>
            </>
          ) : (
            <p className={note}>Add a title, sticker or picture over this clip to attach it to the object.</p>
          )}
        </>
      )}
    </Section>
  )
}
