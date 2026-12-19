/** Background analysis of video files (camera motion, object tracking, …). */

/** Fractions of the picture. */
export interface RegionBox {
  x: number
  y: number
  w: number
  h: number
}

export type AnalysisSpec =
  /** Changes from frame to frame of source seconds from..to, for finding cuts and interesting moments. */
  | { kind: 'scenes'; from: number; to: number }
  /** Camera motion between consecutive frames of source seconds from..to. */
  | { kind: 'motion'; from: number; to: number }
  /** Follows what is inside `box` at source time `at`, forwards to `to` and backwards to `from`. */
  | { kind: 'track'; from: number; at: number; to: number; box: RegionBox }

export interface MotionResult {
  kind: 'motion'
  fps: number
  first: number
  /** Per frame: dx, dy (picture heights), rotation, ln(scale). */
  data: Float32Array
}
export interface TrackResult {
  kind: 'track'
  fps: number
  first: number
  /** Per frame: centre x, y (fractions), scale, rotation, confidence. */
  data: Float32Array
}
export interface ScenesResult {
  kind: 'scenes'
  fps: number
  first: number
  /** Per frame: change of picture and colour, plain change, detail, brightness (each 0..1). */
  data: Float32Array
}
export type AnalysisResult = MotionResult | TrackResult | ScenesResult

export interface TaskProgress {
  id: string
  /** 0..1 */
  progress: number
}
