import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { graphics, launchApp, NO_CARD, screenshot, stubOpenDialog } from '../helpers/app'
import { makeTempDir, makeVideo, removeDir } from '../helpers/fixtures'

/**
 * Phase 5 end-to-end: keyframes (adding, interpolating, easing, retiming,
 * curves), the player's transform and crop handles, Pan & Zoom and motion
 * presets, all driven through the real UI of the built app with real media.
 * Pictures are checked on the compositor's own output (a full-resolution
 * capture) so they are what export will render.
 */

let app: ElectronApplication
let page: Page
let dir: string
const FPS = 30
const SW = 192
const SH = 108

async function until(fn: () => Promise<boolean>, timeout = 30_000) {
  const end = Date.now() + timeout
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('Timed out waiting for the app')
    await new Promise((r) => setTimeout(r, 100))
  }
}
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms))

/** The composited frame at the playhead, downscaled to SW×SH RGBA. */
const sample = () => page.evaluate(([w, h]) => window.__filmfloraPreview!.sample(w, h)!, [SW, SH])
/** Fraction of near-black pixels in a region given as fractions of the frame. */
function blackShare(px: number[], x0: number, y0: number, x1: number, y1: number): number {
  let black = 0
  let all = 0
  for (let y = Math.floor(y0 * SH); y < Math.floor(y1 * SH); y++)
    for (let x = Math.floor(x0 * SW); x < Math.floor(x1 * SW); x++) {
      const i = (y * SW + x) * 4
      all++
      if (px[i] < 20 && px[i + 1] < 20 && px[i + 2] < 20) black++
    }
  return black / all
}

const row = (label: string) => page.locator(`[data-prop="${label}"]`)
const valueField = (label: string) => page.getByRole('spinbutton', { name: `${label} value` })
const kfState = (label: string) => row(label).locator('[data-keyframe-state]').getAttribute('data-keyframe-state')
const clipBox = () => page.locator('[data-kind="video"]').first()
const playheadText = () => page.locator('.text-accent').filter({ hasText: /^\d\d:\d\d:\d\d:\d\d$/ }).first().textContent()

async function setValue(field: Locator, v: number) {
  await field.fill(String(v))
  await field.press('Enter')
}
/** Moves the playhead to a frame with Home + arrow keys (the keyboard frame-step shortcuts). */
async function goToFrame(frame: number) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press('Home')
  for (let i = 0; i < frame; i++) await page.keyboard.press('ArrowRight')
  await until(async () => (await playheadText()) === `00:00:${String(Math.floor(frame / FPS)).padStart(2, '0')}:${String(frame % FPS).padStart(2, '0')}`)
}
/** Opens an inspector tab (the library has tabs with the same names; the inspector's strip comes later). */
async function openTab(name: string) {
  await page.getByRole('tab', { name, exact: true }).last().click()
}

beforeAll(async () => {
  dir = await makeTempDir('filmflora-kf-')
  const file = await makeVideo(join(dir, 'keyframe clip.mp4'), { width: 1920, height: 1080, seconds: 6, fps: FPS })
  ;({ app, page } = await launchApp(join(dir, 'userData')))
  await page.getByRole('button', { name: 'New Project', exact: true }).click()
  await stubOpenDialog(app, [file])
  await page.keyboard.press('Control+i')
  await until(async () => (await page.locator('[title^="keyframe clip.mp4"]').count()) > 0)
  await page.locator('[title^="keyframe clip.mp4"]').first().dblclick()
  await until(async () => (await page.locator('[data-clip-id]').count()) === 2)
  // Wait for the conformed audio (written with the waveform) so audio checks are real.
  await until(async () => (await page.locator('[data-kind="audio"] svg path').count()) > 0, 60_000)
  await clipBox().click()
  await openTab('Video')
}, 180_000)

afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('Phase 5 inspector, keyframes and handles (Electron)', () => {
  it('adds keyframes from the inspector and interpolates between them', async () => {
    await goToFrame(0)
    expect(await kfState('Scale')).toBe('none')
    await row('Scale').getByRole('button', { name: 'Add Scale keyframe' }).click()
    expect(await kfState('Scale')).toBe('here')

    // Changing a keyframed value somewhere else adds the next keyframe there.
    await goToFrame(60)
    expect(await kfState('Scale')).toBe('animated')
    await setValue(valueField('Scale'), 50)
    expect(await kfState('Scale')).toBe('here')
    await until(async () => (await clipBox().locator('[data-keyframe-dots]').getAttribute('data-keyframe-dots')) === '2')

    // Halfway (1 s) a linear ramp 100 → 50 is at 75.
    await goToFrame(30)
    expect(await valueField('Scale').inputValue()).toBe('75')
    await settle()
    const px = await sample()
    // At 75 % the picture no longer covers the corners; at 100 % it did.
    expect(blackShare(px, 0, 0, 0.1, 0.1)).toBeGreaterThan(0.95)
    await goToFrame(0)
    await settle()
    expect(blackShare(await sample(), 0, 0, 0.1, 0.1)).toBeLessThan(0.05)
    await screenshot(page, 'p5-01-scale-keyframes')
  })

  it('jumps between keyframes with the ‹ › buttons', async () => {
    await goToFrame(10)
    await row('Scale').getByRole('button', { name: 'Next Scale keyframe' }).click()
    await until(async () => (await playheadText()) === '00:00:02:00')
    await row('Scale').getByRole('button', { name: 'Previous Scale keyframe' }).click()
    await until(async () => (await playheadText()) === '00:00:00:00')
  })

  it('edits interpolation, retimes keyframes and shapes a bezier curve in the Animation tab', async () => {
    await openTab('Animation')
    const lane = page.locator('[data-lane="scale"]')
    expect(await lane.locator('[data-kf]').count()).toBe(2)
    const first = lane.locator('[data-kf]').first()
    await first.click()
    await expect.poll(() => page.locator('[data-selected-keyframe]').count()).toBe(1)

    // Hold: the value stays 100 until the next keyframe.
    await page.locator('[data-selected-keyframe]').getByRole('combobox').click()
    await page.getByRole('option', { name: 'Hold' }).click()
    await goToFrame(45)
    await openTab('Video')
    expect(await valueField('Scale').inputValue()).toBe('100')

    // Ease In: slower than linear at the midpoint (linear would be 75).
    await openTab('Animation')
    await page.locator('[data-lane="scale"] [data-kf]').first().click()
    await page.locator('[data-selected-keyframe]').getByRole('combobox').click()
    await page.getByRole('option', { name: 'Ease In', exact: true }).click()
    await goToFrame(30)
    await openTab('Video')
    const eased = Number(await valueField('Scale').inputValue())
    expect(eased).toBeGreaterThan(75)
    expect(eased).toBeLessThan(100)

    // Drag a curve handle: the keyframe becomes a custom bezier.
    await openTab('Animation')
    await page.locator('[data-lane="scale"] [data-kf]').first().click()
    const curve = page.locator('svg[data-curve]')
    const before = await curve.getAttribute('data-curve')
    const handle = curve.locator('[data-curve-handle="0"]')
    await handle.scrollIntoViewIfNeeded()
    const hb = (await handle.boundingBox())!
    await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2)
    await page.mouse.down()
    await page.mouse.move(hb.x + 10, hb.y - 60, { steps: 5 })
    await page.mouse.up()
    expect(await curve.getAttribute('data-curve')).not.toBe(before)
    await expect.poll(() => page.locator('[data-selected-keyframe]').getByRole('combobox').textContent()).toContain('Custom Bezier')

    // Retime: drag the second keyframe from 2 s to about 1 s along its lane.
    const second = page.locator('[data-lane="scale"] [data-kf]').nth(1)
    await second.scrollIntoViewIfNeeded()
    const lb = (await lane.boundingBox())!
    const sb = (await second.boundingBox())!
    await page.mouse.move(sb.x + sb.width / 2, sb.y + sb.height / 2)
    await page.mouse.down()
    await page.mouse.move(lb.x + lb.width * (1 / 6), sb.y + sb.height / 2, { steps: 8 })
    await page.mouse.up()
    const label = await page.locator('[data-lane="scale"] [data-kf]').nth(1).getAttribute('aria-label')
    expect(label).toMatch(/at 00:00:0[01]:\d\d$/)
    expect(label).not.toContain('00:00:02:00')
    await screenshot(page, 'p5-02-keyframe-editor')

    // Delete the selected keyframe from the keyboard; one keyframe left.
    await page.locator('[data-lane="scale"] [data-kf]').nth(1).click()
    await page.keyboard.press('Delete')
    await expect.poll(() => page.locator('[data-lane="scale"] [data-kf]').count()).toBe(1)
    // Undo brings it back.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Control+z')
    await expect.poll(() => page.locator('[data-lane="scale"] [data-kf]').count()).toBe(2)
  })

  it('removing the animation keeps the value at the playhead', async () => {
    await goToFrame(60)
    await page.getByRole('button', { name: 'Remove Scale animation' }).click()
    await expect.poll(() => page.locator('[data-lane="scale"]').count()).toBe(0)
    await openTab('Video')
    expect(await kfState('Scale')).toBe('none')
    expect(await valueField('Scale').inputValue()).toBe('50')
    await row('Scale').getByRole('button', { name: 'Reset' }).click()
    expect(await valueField('Scale').inputValue()).toBe('100')
  })

  it('scales and rotates with the handles in the player', async () => {
    await goToFrame(15)
    await settle()
    const corner = page.locator('[data-handle="scale"]').nth(2)
    const cb = (await corner.boundingBox())!
    const canvas = (await page.locator('canvas[data-renderer]').boundingBox())!
    const cx = canvas.x + canvas.width / 2
    const cy = canvas.y + canvas.height / 2
    // Drag the bottom-right corner halfway towards the centre: about 50 %.
    await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2)
    await page.mouse.down()
    await page.mouse.move((cb.x + cb.width / 2 + cx) / 2, (cb.y + cb.height / 2 + cy) / 2, { steps: 6 })
    await page.mouse.up()
    const scale = Number(await valueField('Scale').inputValue())
    expect(scale).toBeGreaterThan(45)
    expect(scale).toBeLessThan(55)

    // Rotate with Shift: the knob above the box, dragged to the right of the centre → 90°.
    const knob = page.locator('[data-handle="rotate"]')
    const kb = (await knob.boundingBox())!
    await page.mouse.move(kb.x + kb.width / 2, kb.y + kb.height / 2)
    await page.keyboard.down('Shift')
    await page.mouse.down()
    await page.mouse.move(cx + 150, cy + 3, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Shift')
    expect(await valueField('Rotation').inputValue()).toBe('90')
    await screenshot(page, 'p5-03-handles')
    // One undo step per drag.
    await page.keyboard.press('Control+z')
    expect(await valueField('Rotation').inputValue()).toBe('0')
    await page.keyboard.press('Control+z')
    expect(await valueField('Scale').inputValue()).toBe('100')
  })

  it('crops with the player handles (Crop & Zoom) and renders the crop', async () => {
    await page.getByRole('button', { name: 'Crop & Zoom' }).click()
    const box = page.locator('[data-crop-box]')
    await expect.poll(() => box.count()).toBe(1)
    const left = page.locator('[data-handle="crop-l"]')
    const lb = (await left.boundingBox())!
    const canvas = (await page.locator('canvas[data-renderer]').boundingBox())!
    await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2)
    await page.mouse.down()
    await page.mouse.move(canvas.x + canvas.width * 0.25, lb.y + lb.height / 2, { steps: 6 })
    await page.mouse.up()
    const cropL = Number(await valueField('Crop Left').inputValue())
    expect(cropL).toBeGreaterThan(22)
    expect(cropL).toBeLessThan(28)
    await screenshot(page, 'p5-04-cropping')
    await page.getByRole('button', { name: 'Done', exact: true }).click()
    await expect.poll(() => box.count()).toBe(0)
    await settle()
    const px = await sample()
    // The left quarter is gone (black); the rest of the picture stays where it was.
    expect(blackShare(px, 0.02, 0.3, 0.2, 0.7)).toBeGreaterThan(0.95)
    expect(blackShare(px, 0.3, 0.3, 0.9, 0.7)).toBeLessThan(0.2)

    // Aspect presets: 1:1 from the crop bar.
    await page.getByRole('button', { name: 'Crop & Zoom' }).click()
    await page.getByRole('toolbar', { name: 'Crop' }).getByRole('button', { name: '1:1' }).click()
    expect(Number(await valueField('Crop Left').inputValue())).toBeCloseTo(21.9, 1)
    await page.keyboard.press('Escape')
    await expect.poll(() => box.count()).toBe(0)
    await page.getByRole('button', { name: 'Reset Crop' }).click()
    expect(await valueField('Crop Left').inputValue()).toBe('0.0')
  })

  it('Pan & Zoom writes scale keyframes over the clip', async () => {
    await page.getByText('Pan & Zoom', { exact: true }).click()
    await page.getByRole('button', { name: 'Zoom In', exact: true }).first().click()
    await page.getByRole('button', { name: 'Apply', exact: true }).click()
    await until(async () => (await clipBox().locator('[data-keyframe-dots]').getAttribute('data-keyframe-dots')) === '2')
    await goToFrame(0)
    expect(await valueField('Scale').inputValue()).toBe('100')
    await goToFrame(179)
    expect(Number(await valueField('Scale').inputValue())).toBeGreaterThan(119)
    await page.getByRole('button', { name: 'Remove', exact: true }).click()
    await expect.poll(() => clipBox().locator('[data-keyframe-dots]').count()).toBe(0)
  })

  it('keeps keyframes on their frames when the clip is split', async () => {
    await goToFrame(0)
    await row('Opacity').getByRole('button', { name: 'Add Opacity keyframe' }).click()
    await goToFrame(120)
    await setValue(valueField('Opacity'), 20)
    await goToFrame(90)
    const before = await valueField('Opacity').inputValue()
    await page.keyboard.press('Control+b')
    await until(async () => (await page.locator('[data-kind="video"]').count()) === 2)
    // The right half starts at 3 s; select it and read the same frame.
    await page.locator('[data-kind="video"]').nth(1).click()
    await openTab('Video')
    expect(await valueField('Opacity').inputValue()).toBe(before)
    await page.keyboard.press('Control+z')
    await until(async () => (await page.locator('[data-kind="video"]').count()) === 1)
  })

  it('motion In presets animate the picture', async () => {
    await clipBox().click()
    await openTab('Animation')
    await page.getByRole('button', { name: 'Zoom In', exact: true }).first().click()
    await goToFrame(0)
    await settle()
    // Starts at half size and transparent: black frame.
    expect(blackShare(await sample(), 0, 0, 1, 1)).toBeGreaterThan(0.95)
    await goToFrame(45)
    await settle()
    expect(blackShare(await sample(), 0.3, 0.3, 0.7, 0.7)).toBeLessThan(0.2)
    await page.getByRole('button', { name: 'None', exact: true }).first().click()
  })

  it('keyframed volume reaches the audio engine', async ({ skip }) => {
    skip((await graphics(page)) === 'none', NO_CARD)
    // Select the audio clip and keyframe its volume at −60 dB (silence) for the whole clip.
    await page.locator('[data-kind="audio"]').first().click()
    await openTab('Audio')
    await goToFrame(0)
    await row('Volume').getByRole('button', { name: 'Add Volume keyframe' }).click()
    await setValue(valueField('Volume'), -60)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Space')
    await settle(1200)
    const silent = (await page.evaluate(() => window.__filmfloraPreview!.read())).audio.level
    await page.keyboard.press('Space')
    // Back to 0 dB at the same keyframe: audible.
    await goToFrame(0)
    await setValue(valueField('Volume'), 0)
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.keyboard.press('Space')
    await settle(1200)
    const loud = (await page.evaluate(() => window.__filmfloraPreview!.read())).audio.level
    await page.keyboard.press('Space')
    expect(silent).toBeLessThan(0.002)
    expect(loud).toBeGreaterThan(0.02)
  })
})
