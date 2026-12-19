import type { Sequence } from '@shared/project'
import type { FrameOptions } from './layers'

/** A preview compositor bound to one canvas: the WebGL2 pipeline or the Canvas 2D fallback. */
export interface PreviewRenderer {
  readonly kind: 'webgl2' | 'canvas2d'
  /** Draws the frame at timeline time `t` into the renderer's canvas. */
  render(seq: Sequence, t: number, opts: FrameOptions): void
  /** Renders a still at an exact size (snapshots and thumbnails). */
  capture(seq: Sequence, t: number, opts: FrameOptions, width: number, height: number): HTMLCanvasElement
  dispose(): void
}

export type { FrameOptions }
