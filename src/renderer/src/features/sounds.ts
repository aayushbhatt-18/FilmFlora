import type { MediaAsset, Sequence } from '@shared/project'
import { useEditor } from '@renderer/store/editorStore'

const pending = (seq: Sequence, media: readonly MediaAsset[], seen = new Set<string>()): boolean =>
  seq.clips.some((c) => {
    const a = c.mediaId ? media.find((m) => m.id === c.mediaId) : undefined
    if (!a || seen.has(a.id)) return false
    seen.add(a.id)
    if (a.compound) return pending(a.compound, media, seen)
    return !!a.url && (a.type === 'audio' || !!a.hasAudio) && !a.audio && !a.jobErrors?.waveform
  })

/** Waits until the sound of every file used in `seq` has been prepared, so a mix made right after importing isn't silent. */
export function soundsReady(seq: Sequence, signal?: AbortSignal): Promise<void> {
  if (!pending(seq, useEditor.getState().media)) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const done = (then: () => void) => {
      off()
      signal?.removeEventListener('abort', stop)
      then()
    }
    const stop = () => done(() => reject(new DOMException('Canceled', 'AbortError')))
    const off = useEditor.subscribe((s, prev) => {
      if (s.media !== prev.media && !pending(seq, s.media)) done(resolve)
    })
    signal?.addEventListener('abort', stop)
  })
}
