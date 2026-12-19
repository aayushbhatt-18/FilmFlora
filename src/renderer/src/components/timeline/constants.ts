import type { Track } from '@shared/project'

export const HEADER_W = 184
export const RULER_H = 30
/** Extra seconds of empty timeline after the last clip. */
export const TAIL_SECONDS = 30

const HEIGHTS: Record<Track['kind'], Record<Track['height'], number>> = {
  video: { compact: 36, normal: 60, tall: 92 },
  audio: { compact: 32, normal: 52, tall: 80 }
}

export const trackHeight = (t: Track): number => HEIGHTS[t.kind][t.height]

/** Picks ruler tick spacing so labeled ticks stay ≥ ~90px apart. */
export function rulerSteps(pxPerSec: number, fps: number): { major: number; minor: number; showFrames: boolean } {
  const frame = 1 / Math.round(fps)
  const candidates = [frame * 5, frame * 10, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800]
  const major = candidates.find((c) => c * pxPerSec >= 90) ?? 3600
  const minorDiv = major >= 60 ? 6 : 5
  return { major, minor: major / minorDiv, showFrames: major < 1 }
}
