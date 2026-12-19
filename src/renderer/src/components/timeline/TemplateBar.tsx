import { ImagePlus, LayoutTemplate } from 'lucide-react'
import { chooseForPlaces, fillPlaces } from '@renderer/features/templates'
import { placeholders } from '@renderer/lib/templates'
import { useEditor } from '@renderer/store/editorStore'
import { Button } from '@renderer/components/ui/primitives'

/** Shown while a template still has empty places. */
export function TemplateBar() {
  const left = useEditor((s) => placeholders(s.sequence).length)
  const media = useEditor((s) => s.media)
  if (left === 0) return null
  const own = media.filter((m) => m.type !== 'audio' && !m.missing)
  return (
    <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line bg-accent/8 px-3 text-[12px]">
      <LayoutTemplate size={15} className="text-accent" />
      <span>{left === 1 ? 'This template has 1 empty place.' : `This template has ${left} empty places.`}</span>
      <span className="text-fg-dim">Fill them all at once, or drop a file onto a place.</span>
      {own.length > 0 && (
        <Button className="ml-auto" onClick={() => fillPlaces(own)}>
          Use Project Media
        </Button>
      )}
      <Button variant="primary" className={own.length > 0 ? '' : 'ml-auto'} onClick={() => void chooseForPlaces()}>
        <ImagePlus size={14} /> Choose Files…
      </Button>
    </div>
  )
}
