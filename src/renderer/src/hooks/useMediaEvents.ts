import { useEffect } from 'react'
import { useEditor } from '@renderer/store/editorStore'
import { configureVideoSources } from '@renderer/lib/playback/videoSources'
import { invalidate } from '@renderer/lib/playback/loop'

/**
 * App-level media wiring:
 * - applies background job updates (thumbnails, filmstrips, waveforms, proxies) to the store
 * - checks once that the bundled FFmpeg/FFprobe actually run
 * - when Chromium can't decode a file for preview, builds a proxy automatically
 * - stops files dropped outside a drop zone from navigating the window
 */
export function useMediaEvents(): void {
  useEffect(() => {
    const api = window.filmflora?.media
    if (!api) return
    const off = api.onJob((u) => useEditor.getState().applyMediaJob(u))

    api
      .ffmpegInfo()
      .then((info) => {
        if (!info.ffmpeg.ok || !info.ffprobe.ok) {
          const which = [!info.ffmpeg.ok && 'FFmpeg', !info.ffprobe.ok && 'FFprobe'].filter(Boolean).join(' and ')
          useEditor.getState().pushToast(`${which} could not be started, so media import won't work. Reinstall FilmFlora to restore it.`, 'warning')
        }
      })
      .catch(() => undefined)

    const notified = new Set<string>()
    configureVideoSources({
      onFrame: invalidate,
      onDecodeError: (mediaId) => {
        const s = useEditor.getState()
        const asset = s.media.find((m) => m.id === mediaId)
        if (!asset || notified.has(mediaId)) return
        notified.add(mediaId)
        if (!asset.proxy) {
          s.pushToast(`"${asset.name}" can't be played directly, so FilmFlora is creating a preview proxy for it.`, 'info')
          s.createProxy(mediaId)
        }
      }
    })

    const block = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes('Files') && !e.defaultPrevented) {
        e.preventDefault()
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
      }
    }
    window.addEventListener('dragover', block)
    window.addEventListener('drop', block)
    return () => {
      off()
      window.removeEventListener('dragover', block)
      window.removeEventListener('drop', block)
    }
  }, [])
}
