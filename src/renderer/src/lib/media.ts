/**
 * Renderer-side media helpers: converting import results into MediaAssets,
 * and small caches for decoded images and waveform peaks so timeline clips,
 * library cards and the preview share one copy of each.
 */
import type { ImportedMedia } from '@shared/media'
import type { MediaAsset } from '@shared/project'
import { STILL_DURATION } from '@shared/project'
import { hashString } from '@engine/ids'

export function assetFromImport(m: ImportedMedia, folder: string, addedAt: number): MediaAsset {
  const p = m.probe
  return {
    id: m.id,
    name: m.name,
    type: p.type,
    duration: p.type === 'image' ? STILL_DURATION : p.duration,
    width: p.width,
    height: p.height,
    hasAudio: p.hasAudio,
    hue: hashString(m.path) % 360,
    folder,
    addedAt,
    path: m.path,
    url: `ffmedia://media/${encodeURIComponent(m.id)}`,
    size: m.size,
    fps: p.fps,
    videoCodec: p.videoCodec,
    audioCodec: p.audioCodec,
    sampleRate: p.sampleRate,
    channels: p.channels,
    bitrate: p.bitrate,
    container: p.container,
    animated: p.animated,
    // SVGs (and other stills) are shown directly; FFmpeg can't render SVG thumbnails.
    thumbUrl: p.videoCodec === 'svg' ? `ffmedia://media/${encodeURIComponent(m.id)}` : undefined
  }
}

export function formatBytes(n: number | undefined): string {
  if (!n) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = n
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i++
  }
  return `${v < 10 && i > 0 ? v.toFixed(1) : Math.round(v)} ${units[i]}`
}

// ------------------------------------------------------------------ peaks

const peakCache = new Map<string, Uint8Array>()
const peakLoads = new Map<string, Promise<Uint8Array>>()

/** Loads waveform peaks (one byte per 1/peaksPerSecond s). Cached for the session. */
export function loadPeaks(url: string): Promise<Uint8Array> {
  const hit = peakCache.get(url)
  if (hit) return Promise.resolve(hit)
  let p = peakLoads.get(url)
  if (!p) {
    p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`)
        return r.arrayBuffer()
      })
      .then((buf) => {
        const peaks = new Uint8Array(buf)
        peakCache.set(url, peaks)
        return peaks
      })
      .finally(() => peakLoads.delete(url))
    peakLoads.set(url, p)
  }
  return p
}

export function cachedPeaks(url: string): Uint8Array | undefined {
  return peakCache.get(url)
}

// ------------------------------------------------------------------ images

const MAX_IMAGES = 200
/** LRU of decoded images used by the canvas preview. */
const images = new Map<string, HTMLImageElement>()

/**
 * Returns a decoded image if ready; otherwise starts loading it and returns
 * undefined. `onReady` fires once when it finishes (used to trigger a redraw).
 */
export function getImage(url: string, onReady?: () => void): HTMLImageElement | undefined {
  const hit = images.get(url)
  if (hit) {
    images.delete(url)
    images.set(url, hit) // refresh LRU position
    return hit.complete && hit.naturalWidth > 0 ? hit : undefined
  }
  const img = new Image()
  img.decoding = 'async'
  img.crossOrigin = 'anonymous' // keeps the preview canvas exportable as PNG
  img.onload = () => onReady?.()
  img.src = url
  images.set(url, img)
  if (images.size > MAX_IMAGES) {
    const oldest = images.keys().next().value
    if (oldest !== undefined) images.delete(oldest)
  }
  return undefined
}

/** Waits until a picture can be drawn. False when it can't be read. */
export async function loadImage(url: string): Promise<boolean> {
  getImage(url)
  const img = images.get(url)!
  return img.decode().then(
    () => true,
    () => img.complete && img.naturalWidth > 0
  )
}

/** Drops cached peaks/images for URLs that belong to removed media. */
export function forgetUrls(urls: (string | undefined)[]): void {
  for (const u of urls) {
    if (!u) continue
    peakCache.delete(u)
    images.delete(u)
  }
}
