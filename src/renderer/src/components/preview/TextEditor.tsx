import { useEffect, useLayoutEffect, useRef } from 'react'
import { getBool, getNum, getStr } from '@engine/properties'
import { titleLayout } from '@renderer/lib/textEngine'
import { useEditor } from '@renderer/store/editorStore'
import { clipGeometry, visibleClipsAt } from './layers'

/**
 * Edits a title's text right where it is in the picture. A transparent text
 * field with the title's own font sits over the player while the compositor
 * leaves the title out. Escape, Ctrl+Enter or clicking elsewhere finishes.
 */
export function TextEditor({ width }: { width: number }) {
  const id = useEditor((s) => s.editingTextId)
  const sequence = useEditor((s) => s.sequence)
  const playhead = useEditor((s) => s.playhead)
  const playing = useEditor((s) => s.playing)
  const editText = useEditor((s) => s.editText)
  const setClipProp = useEditor((s) => s.setClipProp)
  const ref = useRef<HTMLTextAreaElement>(null)
  const clip = id ? visibleClipsAt(sequence, playhead).find((c) => c.id === id) : undefined

  // Editing ends when the title leaves the screen or playback starts.
  useEffect(() => {
    if (id && (!clip || playing)) editText(null)
  }, [id, clip, playing, editText])
  useLayoutEffect(() => {
    if (!id) return
    ref.current?.focus()
    ref.current?.select()
  }, [id])

  if (!clip) return null
  const k = width / sequence.resolution.width
  const g = clipGeometry(clip, sequence)
  const l = titleLayout(clip, sequence.resolution.width)
  const size = getNum(clip, 'fontSize')
  const color = getStr(clip, 'textColor')
  const stroke = getNum(clip, 'strokeWidth')
  // Room for the caret and the next few letters, so typing never wraps early.
  const w = Math.max(l.w + size * 1.5, size * 3)
  const h = Math.max(l.h, size * 1.4)
  const invisible = color.length === 9 && color.endsWith('00')
  return (
    <textarea
      ref={ref}
      aria-label="Title text"
      value={getStr(clip, 'text')}
      spellCheck={false}
      onChange={(e) => setClipProp(clip.id, 'text', e.target.value)}
      onBlur={() => editText(null)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault()
          e.stopPropagation()
          editText(null)
        }
      }}
      className="absolute resize-none overflow-hidden whitespace-pre-wrap border border-dashed border-accent bg-black/25 outline-none"
      style={{
        left: g.cx * k,
        top: g.cy * k,
        width: w,
        height: h,
        padding: `${l.pad / 2}px ${l.pad}px`,
        transform: `translate(-50%, -50%) rotate(${g.rotation}rad) scale(${Math.abs(g.scaleX) * k}, ${Math.abs(g.scaleY) * k})`,
        font: l.lines[0]?.font,
        lineHeight: getNum(clip, 'lineHeight') / 100,
        letterSpacing: getNum(clip, 'letterSpacing'),
        textAlign: getStr(clip, 'textAlign') as 'left' | 'center' | 'right',
        textDecoration: getBool(clip, 'underline') ? 'underline' : undefined,
        color: invisible ? 'transparent' : color,
        caretColor: '#00D1C1',
        WebkitTextStroke: stroke > 0 ? `${stroke * 2}px ${getStr(clip, 'strokeColor')}` : undefined,
        paintOrder: 'stroke fill'
      }}
    />
  )
}
