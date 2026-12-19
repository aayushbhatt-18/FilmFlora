import type { useEditor } from '@renderer/store/editorStore'
import { audioEngine } from '@renderer/lib/playback/audioEngine'
import { videoPoolSize, videoStats } from '@renderer/lib/playback/videoSources'
import type { PreviewRenderer } from './renderer'
import type { GLCompositor } from './gl/glCompositor'

/**
 * Live preview measurements, readable from DevTools (and the end-to-end
 * tests) as `window.__filmfloraPreview.read()`. Collected locally only;
 * nothing leaves the machine.
 */

let active: PreviewRenderer | null = null
const paintTimes: number[] = []
const renderCost: number[] = []

export function setActiveRenderer(r: PreviewRenderer | null): void {
  active = r
}

export function activeRenderer(): PreviewRenderer | null {
  return active
}

/** Records one painted frame while playing (timestamp from the frame loop, render cost in ms). */
export function recordPaint(now: number, costMs: number): void {
  paintTimes.push(now)
  renderCost.push(costMs)
  if (paintTimes.length > 600) paintTimes.shift()
  if (renderCost.length > 600) renderCost.shift()
}

export function resetPaintStats(): void {
  paintTimes.length = 0
  renderCost.length = 0
}

const quantile = (values: number[], p: number) => {
  if (!values.length) return 0
  const v = [...values].sort((a, b) => a - b)
  return v[Math.min(v.length - 1, Math.floor(v.length * p))]
}

export function readPreviewStats() {
  const intervals = paintTimes.slice(1).map((t, i) => t - paintTimes[i])
  const span = paintTimes.length > 1 ? (paintTimes[paintTimes.length - 1] - paintTimes[0]) / 1000 : 0
  return {
    renderer: active?.kind ?? 'none',
    fps: span > 0 ? (paintTimes.length - 1) / span : 0,
    frameIntervalMs: { p50: quantile(intervals, 0.5), p95: quantile(intervals, 0.95), max: Math.max(0, ...intervals) },
    renderMs: { p50: quantile(renderCost, 0.5), p95: quantile(renderCost, 0.95) },
    uploads: active?.kind === 'webgl2' ? (active as GLCompositor).stats.uploads : 0,
    video: { ...videoStats(), pool: videoPoolSize() },
    audio: { level: audioEngine.level(), ...audioEngine.info() }
  }
}

declare global {
  interface Window {
    __filmfloraPreview?: {
      /** The editor's state, for DevTools and the end-to-end tests. */
      store: typeof useEditor
      read: typeof readPreviewStats
      reset: () => void
      /** Renders the current frame at w×h through the active compositor and returns its RGBA bytes. */
      sample: (w: number, h: number) => number[] | null
      /** Compiles every preset on this GPU and returns the problems found. */
      checkPresets: () => string[]
    }
  }
}
