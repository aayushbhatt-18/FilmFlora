import { CircleArrowUp } from 'lucide-react'
import { Button } from '@renderer/components/ui/primitives'
import { update, useUpdate } from '@renderer/features/updates'

/** Only there while a new version can be installed. */
export function UpdateButton() {
  const { status, version, progress = 0 } = useUpdate()
  if (status === 'downloading')
    return (
      <span role="status" data-testid="update-progress" title={`Downloading version ${version}`} className="flex h-7 items-center gap-2 whitespace-nowrap px-2 text-[11px] tabular-nums text-fg-muted">
        <span className="h-1.5 w-12 overflow-hidden rounded-full bg-raised">
          <span className="block h-full rounded-full bg-accent" style={{ width: `${progress * 100}%` }} />
        </span>
        {Math.round(progress * 100)}%
      </span>
    )
  if (status !== 'available' && status !== 'ready') return null
  return (
    <Button onClick={() => void update()} title={`Install version ${version}`} className="border border-accent text-accent">
      <CircleArrowUp size={14} className="max-[1200px]:hidden" />
      Update
    </Button>
  )
}
