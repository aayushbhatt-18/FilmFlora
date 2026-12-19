import { Crosshair } from 'lucide-react'
import type { Clip } from '@shared/project'
import { getBool, getStr } from '@engine/properties'
import { blurBehind, setCutout, setPortrait, startCutout } from '@renderer/features/cutout'
import { useModels } from '@renderer/features/models'
import { matteState, retryMatte, useMattes } from '@renderer/lib/playback/mattes'
import { useEditor } from '@renderer/store/editorStore'
import { ModelGate } from '@renderer/components/ui/ModelGate'
import { Button, FieldRow, Section } from '@renderer/components/ui/primitives'
import { Prop } from './Prop'

const note = 'px-3 pb-1.5 text-[11px] leading-snug text-fg-dim'

/** What the cutout of this clip is waiting for. */
function MatteNote({ clip }: { clip: Clip }) {
  useMattes((s) => s.map)
  const asset = useEditor((s) => s.media.find((m) => m.id === clip.mediaId))
  if (!asset) return null
  const e = matteState(clip, asset)
  if (e?.status === 'ready') return null
  if (e?.status === 'failed')
    return (
      <p className={note}>
        The cutout could not be made. {e.error}{' '}
        <button className="text-accent hover:underline" onClick={() => retryMatte(clip, asset)}>
          Try again
        </button>
      </p>
    )
  return <p className={note}>Working on it… the whole picture is shown until the cutout is ready.</p>
}

function EdgeControls({ clip }: { clip: Clip }) {
  return (
    <>
      <MatteNote clip={clip} />
      <Prop clip={clip} k="cutShift" keyframe={false} />
      <Prop clip={clip} k="cutSoft" keyframe={false} />
      <Prop clip={clip} k="cutInvert" />
      <FieldRow label="Background">
        <Button onClick={() => blurBehind(clip.id)}>Add Blurred Background</Button>
      </FieldRow>
    </>
  )
}

/** AI Portrait and Smart Cutout. */
export function CutoutSections({ clip }: { clip: Clip }) {
  const asset = useEditor((s) => s.media.find((m) => m.id === clip.mediaId))
  const models = useModels((s) => s.installed)
  const tool = useEditor((s) => s.playerTool?.kind === 'cut' && s.playerTool.clipId === clip.id)
  const setTool = useEditor((s) => s.setPlayerTool)
  const portrait = getBool(clip, 'aiPortrait')
  const cutout = getBool(clip, 'smartCutout')
  const real = !!asset?.url
  const only = <p className={note}>This works on imported video clips.</p>
  return (
    <>
      <Section title="AI Portrait" defaultOpen={false} {...(real && models?.portrait ? { enabled: portrait, onToggleEnabled: (v: boolean) => setPortrait(clip.id, v) } : {})}>
        {!real ? only : <ModelGate id="portrait">{portrait ? <EdgeControls clip={clip} /> : <p className={note}>Removes the background behind people. Layers below the clip show through.</p>}</ModelGate>}
      </Section>
      <Section title="Smart Cutout" defaultOpen={false} {...(real && models?.object ? { enabled: cutout, onToggleEnabled: (v: boolean) => setCutout(clip.id, v) } : {})}>
        {!real ? (
          only
        ) : (
          <ModelGate id="object">
            <FieldRow label="Object">
              <Button onClick={() => (tool ? setTool(null) : startCutout(clip.id))}>
                <Crosshair size={13} /> {tool ? 'Cancel' : getStr(clip, 'cutPoints') ? 'Choose Again…' : 'Choose the Object…'}
              </Button>
            </FieldRow>
            {cutout ? <EdgeControls clip={clip} /> : <p className={note}>Click on anything in the player to cut it out and follow it through the clip.</p>}
          </ModelGate>
        )}
      </Section>
    </>
  )
}
