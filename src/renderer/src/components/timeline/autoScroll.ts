/** Scroll speeds, in pixels per second, while something is dragged to the timeline's edge. */
export const EDGE_SCROLL_X = 720
export const EDGE_SCROLL_Y = 480

/**
 * Seconds to scroll for in this frame. `last` is the previous frame's time, or 0
 * for the first one. Going by time instead of by frame, a slow computer and a
 * fast screen scroll equally far; a long pause isn't caught up in one jump.
 */
export const scrollSeconds = (now: number, last: number): number => (last ? Math.min(Math.max(now - last, 1), 250) / 1000 : 1 / 60)
