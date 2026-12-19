import { describe, expect, it } from 'vitest'
import { scrollSeconds } from '@renderer/components/timeline/autoScroll'

describe('scrolling at the edge of the timeline', () => {
  it.each([20, 60, 144, 240])('covers the same distance in a second at %s frames per second', (fps) => {
    let total = 0
    for (let i = 1; i <= fps; i++) total += scrollSeconds(1000 + (i * 1000) / fps, 1000 + ((i - 1) * 1000) / fps)
    expect(total).toBeCloseTo(1, 6)
  })
  it('starts at once and does not jump after a pause', () => {
    expect(scrollSeconds(5000, 0)).toBeCloseTo(1 / 60)
    expect(scrollSeconds(9000, 1000)).toBe(0.25)
  })
})
