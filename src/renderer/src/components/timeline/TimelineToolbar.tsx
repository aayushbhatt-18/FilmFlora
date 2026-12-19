import {
  Activity,
  Crop,
  Diamond,
  Flag,
  Gauge,
  Link,
  LinkOff,
  Magnet,
  MicVocal,
  Minus,
  MoveHorizontal,
  Palette,
  Plus,
  Redo2,
  Scissors,
  SlidersVertical,
  Snowflake,
  SquareSplitVertical,
  Trash,
  Undo2,
  Maximize2,
  Clapperboard
} from 'lucide-react'
import { renderPreview } from '@renderer/features/exports'
import { selectActiveItem, useEditor, MAX_PX_PER_SEC, MIN_PX_PER_SEC } from '@renderer/store/editorStore'
import { IconButton, Slider } from '@renderer/components/ui/primitives'
import { toggleMixer, useMixer } from '@renderer/components/audio/Mixer'
import { openRecorder } from '@renderer/features/recorder'
import { HistoryButton } from './HistoryPanel'

const Divider = () => <span className="mx-1 h-5 w-px shrink-0 bg-line" />

// Zoom slider is logarithmic so each step feels uniform.
const LOG_MIN = Math.log(MIN_PX_PER_SEC)
const LOG_MAX = Math.log(MAX_PX_PER_SEC)

export function TimelineToolbar() {
  const canUndo = useEditor((s) => s.past.length > 0)
  const canRedo = useEditor((s) => s.future.length > 0)
  const hasSel = useEditor((s) => s.selectedClipIds.length > 0)
  const hasItem = useEditor((s) => selectActiveItem(s) !== null)
  const snapping = useEditor((s) => s.snapping)
  const ripple = useEditor((s) => s.ripple)
  const linked = useEditor((s) => s.linkedSelection)
  const pxPerSec = useEditor((s) => s.pxPerSec)
  const mixerOpen = useMixer((s) => s.open)
  const a = useEditor.getState()

  return (
    <div className="flex h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-line bg-panel px-2 [scrollbar-width:none]">
      <IconButton label="Undo" action="undo" onClick={a.undo} disabled={!canUndo}>
        <Undo2 size={16} />
      </IconButton>
      <IconButton label="Redo" action="redo" onClick={a.redo} disabled={!canRedo}>
        <Redo2 size={16} />
      </IconButton>
      <HistoryButton />
      <Divider />
      <IconButton label="Delete" action="delete" onClick={() => a.deleteSelected()} disabled={!hasSel && !hasItem}>
        <Trash size={16} />
      </IconButton>
      <IconButton label="Split at playhead" action="split" onClick={a.splitAtPlayhead}>
        <Scissors size={16} />
      </IconButton>
      <IconButton label="Crop & Zoom" onClick={a.startCrop} disabled={!hasSel}>
        <Crop size={16} />
      </IconButton>
      <IconButton label="Speed" onClick={() => a.openInspectorTab('speed')}>
        <Gauge size={16} />
      </IconButton>
      <IconButton label="Color" onClick={() => a.openInspectorTab('color')}>
        <Palette size={16} />
      </IconButton>
      <IconButton label="Keyframe panel" onClick={() => a.openInspectorTab('animation')}>
        <Diamond size={16} />
      </IconButton>
      <IconButton label="Freeze frame" onClick={a.freezeFrame} disabled={!hasSel}>
        <Snowflake size={16} />
      </IconButton>
      <IconButton label="Detach audio" onClick={a.detachAudio} disabled={!hasSel}>
        <SquareSplitVertical size={16} />
      </IconButton>
      <IconButton label="Record voiceover" onClick={() => openRecorder('voice')}>
        <MicVocal size={16} />
      </IconButton>
      <IconButton label="Auto Beat Sync" onClick={() => a.openDialog('beats')}>
        <Activity size={16} />
      </IconButton>
      <IconButton label="Add marker" action="marker" onClick={a.addMarker}>
        <Flag size={16} />
      </IconButton>

      <div className="ml-auto flex shrink-0 items-center gap-0.5 pl-2">
        <IconButton label={snapping ? 'Snapping on' : 'Snapping off'} action="snapping" active={snapping} onClick={a.toggleSnapping}>
          <Magnet size={16} />
        </IconButton>
        <IconButton label={ripple ? 'Ripple edit on' : 'Ripple edit off'} active={ripple} onClick={a.toggleRipple}>
          <MoveHorizontal size={16} />
        </IconButton>
        <IconButton label={linked ? 'Linked selection on' : 'Linked selection off'} active={linked} onClick={a.toggleLinkedSelection}>
          {linked ? <Link size={16} /> : <LinkOff size={16} />}
        </IconButton>
        <IconButton label="Render preview" onClick={() => void renderPreview()}>
          <Clapperboard size={16} />
        </IconButton>
        <IconButton label="Audio mixer" active={mixerOpen} onClick={toggleMixer}>
          <SlidersVertical size={16} />
        </IconButton>
        <Divider />
        <IconButton label="Fit timeline" action="fit" onClick={a.fitTimeline}>
          <Maximize2 size={15} />
        </IconButton>
        <IconButton label="Zoom out" action="zoomOut" onClick={() => a.zoomBy(0.8)}>
          <Minus size={15} />
        </IconButton>
        <Slider
          className="w-[110px] grow-0"
          value={(Math.log(pxPerSec) - LOG_MIN) / (LOG_MAX - LOG_MIN)}
          min={0}
          max={1}
          step={0.001}
          onChange={(p) => a.setPxPerSec(Math.exp(LOG_MIN + p * (LOG_MAX - LOG_MIN)))}
          label="Timeline zoom"
        />
        <IconButton label="Zoom in" action="zoomIn" onClick={() => a.zoomBy(1.25)}>
          <Plus size={15} />
        </IconButton>
      </div>
    </div>
  )
}
