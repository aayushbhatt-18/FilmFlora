import { Mixer } from '@renderer/components/audio/Mixer'
import { TimelineToolbar } from './TimelineToolbar'
import { CompoundBar } from './CompoundBar'
import { TemplateBar } from './TemplateBar'
import { Timeline } from './Timeline'

export function TimelinePanel() {
  return (
    <div className="flex h-full min-h-0 flex-col bg-panel">
      <TimelineToolbar />
      <CompoundBar />
      <TemplateBar />
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <Timeline />
        </div>
        <Mixer />
      </div>
    </div>
  )
}
