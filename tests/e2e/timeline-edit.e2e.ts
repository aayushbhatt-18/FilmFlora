import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, screenshot, stubOpenDialog } from '../helpers/app'
import { makeTempDir, makeVideo, removeDir } from '../helpers/fixtures'

/**
 * Phase 3 end-to-end: real mouse drags on the timeline of the built app,
 * checking exact clip positions through the clips' data attributes.
 */

let app: ElectronApplication
let page: Page
let dir: string
const PX = 40 // default zoom: 40 px per second

interface ClipInfo {
  id: string
  start: number
  duration: number
  sourceIn: number
  track: string
  kind: string
  name: string
}

const clips = (): Promise<ClipInfo[]> =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('[data-clip-id]')).map((el) => ({
      id: el.dataset.clipId!,
      start: Number(el.dataset.start),
      duration: Number(el.dataset.duration),
      sourceIn: Number(el.dataset.sourceIn),
      track: el.dataset.track!,
      kind: el.dataset.kind!,
      name: el.getAttribute('aria-label') ?? ''
    }))
  )

const clipEl = (id: string) => page.locator(`[data-clip-id="${id}"]`)
const box = async (id: string) => (await clipEl(id).boundingBox())!

/** Real mouse drag in small steps. */
async function drag(x: number, y: number, dx: number, dy = 0, opts: { alt?: boolean; beforeUp?: () => Promise<void> } = {}) {
  if (opts.alt) await page.keyboard.down('Alt')
  await page.mouse.move(x, y)
  await page.mouse.down()
  const steps = 12
  for (let i = 1; i <= steps; i++) await page.mouse.move(x + (dx * i) / steps, y + (dy * i) / steps)
  if (opts.beforeUp) await opts.beforeUp()
  await page.mouse.up()
  if (opts.alt) await page.keyboard.up('Alt')
}

const byName = async (part: string, kind?: string) => (await clips()).filter((c) => c.name.includes(part) && (!kind || c.kind === kind))
const near = (a: number, b: number, tol = 1 / 60) => expect(Math.abs(a - b)).toBeLessThan(tol)

/** Polls until `fn` is truthy (usable in hooks, where expect.poll is not allowed). */
async function until(fn: () => Promise<boolean>, timeout = 30_000) {
  const end = Date.now() + timeout
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('Timed out waiting for the app')
    await new Promise((r) => setTimeout(r, 100))
  }
}

let v1: ClipInfo // first video clip
let a1: ClipInfo // its linked audio

beforeAll(async () => {
  dir = await makeTempDir('filmflora-tl-')
  const first = await makeVideo(join(dir, 'first.mp4'), { seconds: 6 })
  const second = await makeVideo(join(dir, 'second.mp4'), { seconds: 4 })
  ;({ app, page } = await launchApp(join(dir, 'userData')))
  await page.getByRole('button', { name: 'New Project', exact: true }).click()
  await stubOpenDialog(app, [first, second])
  await page.keyboard.press('Control+i')
  await until(async () => (await page.locator('[title^="second.mp4"]').count()) > 0)
  await page.locator('[title^="first.mp4"]').first().dblclick()
  await until(async () => (await clips()).length === 2)
  ;[v1] = await byName('first', 'video')
  ;[a1] = await byName('first', 'audio')
})

afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('Phase 3 timeline editing (Electron)', () => {
  it('places media with its linked audio at the playhead', async () => {
    expect(v1).toMatchObject({ start: 0, sourceIn: 0 })
    near(v1.duration, 6, 0.05)
    expect(a1.start).toBe(0)
  })

  it('moves a clip by dragging, with its linked audio', async () => {
    const b = await box(v1.id)
    await drag(b.x + b.width / 2, b.y + b.height / 2, 2 * PX)
    const [v, a] = [await byName('first', 'video'), await byName('first', 'audio')]
    near(v[0].start, 2)
    near(a[0].start, 2)
  })

  it('undoes and redoes the whole drag as one step', async () => {
    await page.keyboard.press('Control+z')
    near((await byName('first', 'video'))[0].start, 0)
    await page.keyboard.press('Control+y')
    near((await byName('first', 'video'))[0].start, 2)
  })

  it('trims the right edge (and the linked audio with it)', async () => {
    const b = await box(v1.id)
    await drag(b.x + b.width - 2, b.y + b.height / 2, -PX)
    near((await byName('first', 'video'))[0].duration, 5, 0.05)
    near((await byName('first', 'audio'))[0].duration, 5, 0.05)
  })

  it('cannot trim past the end of the source media', async () => {
    const b = await box(v1.id)
    await drag(b.x + b.width - 2, b.y + b.height / 2, 5 * PX)
    near((await byName('first', 'video'))[0].duration, 6, 0.05) // 6 s file
    await page.keyboard.press('Control+z')
    near((await byName('first', 'video'))[0].duration, 5, 0.05)
  })

  it('snaps a dragged clip to the end of another clip', async () => {
    await page.keyboard.press('Home')
    await page.locator('[title^="second.mp4"]').first().dblclick()
    await expect.poll(async () => (await byName('second', 'video')).length).toBe(1)
    const second = (await byName('second', 'video'))[0]
    expect(second.track).not.toBe(v1.track) // V1 was busy at 0, so it went on V2
    const firstEnd = (await byName('first', 'video'))[0]
    const target = firstEnd.start + firstEnd.duration // ≈ 7
    const b = await box(second.id)
    // Drop 5 px short of the edge: snapping must land it exactly on it.
    await drag(b.x + 20, b.y + b.height / 2, target * PX - 5)
    near((await byName('second', 'video'))[0].start, target, 1e-3)
  })

  it('moves a clip to another track by dragging vertically', async () => {
    const second = (await byName('second', 'video'))[0]
    const b = await box(second.id)
    const lane = (await page.locator(`[data-lane="${v1.track}"]`).boundingBox())!
    await drag(b.x + 20, b.y + b.height / 2, 0, lane.y + lane.height / 2 - (b.y + b.height / 2))
    const moved = (await byName('second', 'video'))[0]
    expect(moved.track).toBe(v1.track)
    near(moved.start, second.start, 1e-3)
  })

  it('roll-edits the cut between two touching clips with Alt+drag', async () => {
    const second = (await byName('second', 'video'))[0]
    const b = await box(second.id)
    await drag(b.x + 2, b.y + b.height / 2, PX, 0, { alt: true })
    const first = (await byName('first', 'video'))[0]
    const after = (await byName('second', 'video'))[0]
    near(first.start + first.duration, after.start)
    near(after.start, second.start + 1)
    near(after.sourceIn, 1)
    near(after.start + after.duration, second.start + second.duration) // overall length unchanged
  })

  it('refuses to slip a clip whose linked audio has no spare material (keeps sync)', async () => {
    const before = (await byName('second', 'video'))[0]
    const b = await box(before.id)
    await drag(b.x + b.width / 2, b.y + b.height / 2, PX, 0, { alt: true })
    near((await byName('second', 'video'))[0].sourceIn, before.sourceIn)
  })

  it('slips a clip with Alt+drag on its body', async () => {
    await page.getByRole('button', { name: 'Linked selection on' }).click()
    const before = (await byName('second', 'video'))[0]
    const b = await box(before.id)
    await drag(b.x + b.width / 2, b.y + b.height / 2, PX, 0, { alt: true })
    const after = (await byName('second', 'video'))[0]
    near(after.start, before.start)
    near(after.duration, before.duration)
    near(after.sourceIn, before.sourceIn - 1) // dragged right = earlier material
    await page.getByRole('button', { name: 'Linked selection off' }).click()
  })

  it('cancels a drag with Escape', async () => {
    const before = (await byName('first', 'video'))[0]
    const b = await box(before.id)
    await drag(b.x + 30, b.y + b.height / 2, 3 * PX, 0, { beforeUp: () => page.keyboard.press('Escape') })
    near((await byName('first', 'video'))[0].start, before.start)
  })

  it('ripple-trims: later clips on the track follow the edit', async () => {
    await page.getByRole('button', { name: 'Ripple edit off' }).click()
    const first = (await byName('first', 'video'))[0]
    const second = (await byName('second', 'video'))[0]
    const b = await box(first.id)
    await drag(b.x + b.width - 2, b.y + b.height / 2, -PX)
    near((await byName('first', 'video'))[0].duration, first.duration - 1)
    near((await byName('second', 'video'))[0].start, second.start - 1)
    await page.getByRole('button', { name: 'Ripple edit on' }).click()
  })

  it('freeze frame keeps the linked audio in sync', async () => {
    const first = (await byName('first', 'video'))[0]
    const topLane = (await page.locator('[data-lane]').first().boundingBox())!
    // Put the playhead 1.5 s into the first clip by clicking the ruler (just above the top lane).
    await page.mouse.click(topLane.x + (first.start + 1.5) * PX, topLane.y - 12)
    await clipEl(first.id).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Freeze Frame' }).click()
    const vids = (await byName('first', 'video')).sort((x, y) => x.start - y.start)
    const auds = (await byName('first', 'audio')).sort((x, y) => x.start - y.start)
    const freeze = (await clips()).find((c) => c.kind === 'image')!
    near(freeze.start, first.start + 1.5)
    near(freeze.duration, 2)
    expect(vids).toHaveLength(2)
    expect(auds).toHaveLength(2)
    near(vids[1].start, freeze.start + 2)
    near(auds[1].start, vids[1].start) // audio after the freeze lines up with video
    near(auds[1].sourceIn, vids[1].sourceIn)
    await screenshot(page, '05-timeline-edits')
  })

  it('renders only the visible part of the ruler at maximum zoom', async () => {
    for (let i = 0; i < 40; i++) await page.keyboard.press('Equal')
    const ticks = await page.evaluate(() => document.querySelectorAll('[data-timeline-scroll] svg line').length)
    expect(ticks).toBeGreaterThan(10)
    expect(ticks).toBeLessThan(1500)
    await page.keyboard.press('Shift+Z')
  })

  it('stays responsive with 120+ clips (drag and scroll timing)', async () => {
    // Fill the timeline by pasting the first clip (and its audio) 60 times.
    const first = (await byName('first', 'video'))[0]
    await clipEl(first.id).click()
    await page.keyboard.press('Control+c')
    for (let i = 0; i < 60; i++) await page.keyboard.press('Control+v')
    const count = (await page.evaluate(() => document.querySelectorAll('[data-clip-id]').length))
    const total = await page.evaluate(() => Number(document.querySelector('[data-timeline-scroll]')!.scrollWidth))
    expect(total).toBeGreaterThan(5000)
    // Drag timing: time from each pointer move to the next painted frame.
    const b = await box(first.id)
    await page.evaluate(() => {
      const w = window as unknown as { __frames: number[] }
      w.__frames = []
      let last = performance.now()
      const loop = (t: number) => {
        w.__frames.push(t - last)
        last = t
        if (w.__frames.length < 400) requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    })
    await page.mouse.move(b.x + 20, b.y + b.height / 2)
    await page.mouse.down()
    for (let i = 1; i <= 60; i++) await page.mouse.move(b.x + 20 + i * 3, b.y + b.height / 2)
    await page.mouse.up()
    for (let i = 0; i < 30; i++) await page.mouse.wheel(200, 0)
    const frames = await page.evaluate(() => (window as unknown as { __frames: number[] }).__frames.slice(5))
    frames.sort((x, y) => x - y)
    const p50 = frames[Math.floor(frames.length * 0.5)]
    const p95 = frames[Math.floor(frames.length * 0.95)]
    console.log(`timeline perf: ${count} rendered clips (virtualized), frame time p50 ${p50.toFixed(1)} ms, p95 ${p95.toFixed(1)} ms over ${frames.length} frames`)
    expect(p95).toBeLessThan(50)
    await page.keyboard.press('Control+z') // undo the drag
  })

  it('undoes every edit back to the first placement', async () => {
    for (let i = 0; i < 120; i++) await page.keyboard.press('Control+z')
    const all = await clips()
    expect(all).toHaveLength(0) // even the first placement is undoable
    await page.keyboard.press('Control+y')
    await expect.poll(async () => (await clips()).length).toBe(2)
  })
})
