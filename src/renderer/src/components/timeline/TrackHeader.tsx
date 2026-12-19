import { memo, useState } from 'react'
import { ContextMenu } from 'radix-ui'
import { AudioLines, ChevronsUpDown, Eye, EyeOff, Lock, LockOpen, Trash, Video, Volume2, VolumeX } from 'lucide-react'
import type { Track } from '@shared/project'
import { useEditor } from '@renderer/store/editorStore'
import { IconButton, menuContentClass, menuItemClass, menuSeparatorClass } from '@renderer/components/ui/primitives'
import { cn } from '@renderer/lib/cn'

/** Memoized: dragging a clip redraws the timeline for every mouse move, the headers stay the same. */
export const TrackHeader = memo(function TrackHeader({ track, height }: { track: Track; height: number }) {
  const a = useEditor.getState()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(track.name)
  const compact = height < 44
  const KindIcon = track.kind === 'video' ? Video : AudioLines

  const commitName = () => {
    setEditing(false)
    if (draft.trim() && draft !== track.name) a.renameTrack(track.id, draft)
    else setDraft(track.name)
  }

  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>
        <div
          className={cn('group flex h-full items-center gap-1 border-b border-r border-line-soft bg-panel px-2', track.locked && 'bg-[#2a2a2e]')}
          style={{ height }}
        >
          <KindIcon size={13} className={cn('shrink-0', track.kind === 'video' ? 'text-[#7fb6d9]' : 'text-[#6fd3a4]')} />
          <div className="min-w-0 grow">
            {editing ? (
              <input
                autoFocus
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitName()
                  if (e.key === 'Escape') {
                    setDraft(track.name)
                    setEditing(false)
                  }
                }}
                className="h-5 w-full rounded border border-accent bg-panel-2 px-1 text-[11px] text-fg outline-none"
              />
            ) : (
              <span className="block truncate text-[11px] text-fg-muted" onDoubleClick={() => setEditing(true)} title="Double-click to rename">
                {track.name}
              </span>
            )}
          </div>
          <div className={cn('flex shrink-0 items-center', compact && 'scale-90')}>
            <IconButton label={track.locked ? 'Unlock track' : 'Lock track'} size="sm" active={track.locked} onClick={() => a.toggleTrackFlag(track.id, 'locked')}>
              {track.locked ? <Lock size={12} /> : <LockOpen size={12} />}
            </IconButton>
            {track.kind === 'video' && (
              <IconButton label={track.hidden ? 'Show track' : 'Hide track'} size="sm" active={track.hidden} onClick={() => a.toggleTrackFlag(track.id, 'hidden')}>
                {track.hidden ? <EyeOff size={12} /> : <Eye size={12} />}
              </IconButton>
            )}
            <IconButton label={track.muted ? 'Unmute track' : 'Mute track'} size="sm" active={track.muted} onClick={() => a.toggleTrackFlag(track.id, 'muted')}>
              {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
            </IconButton>
            <IconButton label="Track height" size="sm" onClick={() => a.cycleTrackHeight(track.id)} className="opacity-0 group-hover:opacity-100">
              <ChevronsUpDown size={12} />
            </IconButton>
          </div>
        </div>
      </ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuContentClass}>
          <ContextMenu.Item className={menuItemClass} onSelect={() => setEditing(true)}>
            Rename Track
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.cycleTrackHeight(track.id)}>
            Change Track Height
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.addTrack('video')}>
            Add Video Track
          </ContextMenu.Item>
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.addTrack('audio')}>
            Add Audio Track
          </ContextMenu.Item>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={cn(menuItemClass, 'text-danger data-[highlighted]:text-danger')} onSelect={() => a.deleteTrack(track.id)}>
            <Trash size={13} /> Delete Track
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
})
