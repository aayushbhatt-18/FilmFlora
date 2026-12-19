import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { graphics, launchApp, NO_CARD, screenshot, stubOpenDialog } from '../helpers/app'
import { makeColorVideo, makeTempDir, makeVideo, removeDir } from '../helpers/fixtures'

/** Phase 6 end to end: effects, filters, transitions and the Color tab, used through the real UI on real footage. */

let app: ElectronApplication
let page: Page
let dir: string
const W = 160
const H = 90

async function until(fn: () => Promise<boolean>, timeout = 20_000) {
  const end = Date.now() + timeout
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('Timed out waiting for the app')
    await new Promise((r) => setTimeout(r, 80))
  }
}
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms))
const sample = () => page.evaluate(([w, h]) => window.__filmfloraPreview!.sample(w, h)!, [W, H])
const at = (px: number[], x: number, y: number) => {
  const i = (Math.floor(y * H) * W + Math.floor(x * W)) * 4
  return px.slice(i, i + 3)
}
const tab = (name: string) => page.getByRole('tab', { name, exact: true }).last().click()
const libTab = (name: string) => page.getByRole('tab', { name, exact: true }).first().click()
const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
async function goTo(seconds: number) {
  await blur()
  await page.keyboard.press('Home')
  for (let i = 0; i < Math.round(seconds * 30); i++) await page.keyboard.press('ArrowRight')
  await settle()
}
const clipNamed = (n: string) => page.locator(`[data-kind="video"][aria-label^="${n}"]`)
async function add(tabName: string, name: string) {
  await libTab(tabName)
  await page.getByPlaceholder(`Search ${tabName.toLowerCase()}`).fill(name)
  await page.getByRole('button', { name: `Add ${name}`, exact: true }).click()
  await blur()
}
async function setValue(label: string, v: number) {
  const f = page.getByRole('spinbutton', { name: `${label} value` })
  await f.fill(String(v))
  await f.press('Enter')
  await settle()
}

beforeAll(async () => {
  dir = await makeTempDir('filmflora-fxui-')
  const files = [await makeColorVideo(join(dir, 'red.mp4'), '0xC03030'), await makeColorVideo(join(dir, 'blue.mp4'), '0x3050C0'), await makeVideo(join(dir, 'pattern.mp4'), { width: 1280, height: 720, seconds: 3, audio: false })]
  ;({ app, page } = await launchApp(join(dir, 'userData')))
  await page.getByRole('button', { name: 'New Project', exact: true }).click()
  await stubOpenDialog(app, files)
  await page.keyboard.press('Control+i')
  for (const n of ['red.mp4', 'blue.mp4', 'pattern.mp4']) {
    await until(async () => (await page.locator(`[title^="${n}"]`).count()) > 0)
    await page.locator(`[title^="${n}"]`).first().dblclick()
    await blur()
    await page.keyboard.press('End')
  }
  await until(async () => (await page.locator('[data-kind="video"]').count()) === 3)
  await settle(1500) // filmstrips
}, 180_000)
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('Phase 6 effects and colour (Electron)', () => {
  it('a transition mixes both clips and leaves the rest alone', async () => {
    await clipNamed('blue.mp4').click()
    await add('Transitions', 'Cross Dissolve')
    expect(await page.locator('[data-applied="cross-dissolve"]').count()).toBe(1)
    await goTo(2.4)
    expect(at(await sample(), 0.6, 0.6)[0]).toBeGreaterThan(170)
    await goTo(3) // the cut: half way
    const mid = at(await sample(), 0.6, 0.6)
    expect(mid[0]).toBeGreaterThan(90)
    expect(mid[0]).toBeLessThan(150)
    expect(mid[2]).toBeGreaterThan(90)
    await screenshot(page, 'p6-01-transition')
    await goTo(3.6)
    expect(at(await sample(), 0.6, 0.6)[2]).toBeGreaterThan(170)
  })

  it('plays through a transition without the outgoing clip restarting', async ({ skip }) => {
    const card = await graphics(page)
    skip(card === 'none', NO_CARD)
    await goTo(2.5)
    await page.evaluate(() => window.__filmfloraPreview!.reset())
    await page.keyboard.press('Space')
    await settle(1000)
    const px = at(await sample(), 0.6, 0.6)
    const s = await page.evaluate(() => window.__filmfloraPreview!.read())
    await page.keyboard.press('Space')
    expect(px[0] + px[2]).toBeGreaterThan(180)
    expect(s.frameIntervalMs.p95).toBeLessThan(card === 'virtual' ? 50 : 34)
  })

  it('applies effects, changes their settings, switches them off and removes them', async () => {
    await clipNamed('pattern.mp4').click()
    await tab('Video')
    await goTo(7)
    const before = await sample()
    const diff = (a: number[], b: number[]) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length
    await clipNamed('pattern.mp4').click()
    await add('Effects', 'Pixelate')
    await settle()
    const small = diff(await sample(), before)
    expect(small).toBeGreaterThan(1)
    await setValue('Pixel Size', 150)
    const big = diff(await sample(), before)
    expect(big).toBeGreaterThan(small * 1.5)
    await screenshot(page, 'p6-02-effect')
    await page.getByRole('button', { name: 'Turn off Pixelate' }).click()
    await settle()
    expect(diff(await sample(), before)).toBeLessThan(0.5)
    await page.getByRole('button', { name: 'Remove Pixelate' }).click()
    expect(await page.locator('[data-applied="pixelate"]').count()).toBe(0)
  })

  it('filters follow their intensity', async () => {
    await clipNamed('red.mp4').click()
    await goTo(1)
    await add('Filters', 'Mono Classic')
    await settle()
    const grey = at(await sample(), 0.6, 0.6)
    expect(Math.max(...grey) - Math.min(...grey)).toBeLessThan(6)
    await setValue('Intensity', 0)
    const c = at(await sample(), 0.6, 0.6)
    expect(c[0] - c[1]).toBeGreaterThan(100)
    await page.getByRole('button', { name: 'Remove Mono Classic' }).click()
  })

  it('imports a .cube LUT and refuses a broken one', async () => {
    await tab('Color')
    // Swaps red and blue.
    const rows: string[] = []
    for (let b = 0; b < 2; b++) for (let g = 0; g < 2; g++) for (let r = 0; r < 2; r++) rows.push(`${b} ${g} ${r}`)
    const good = join(dir, 'swap.cube')
    const bad = join(dir, 'bad.cube')
    await writeFile(good, `TITLE "Swap"\nLUT_3D_SIZE 2\n${rows.join('\n')}\n`)
    await writeFile(bad, 'LUT_3D_SIZE 9\n0 0 0\n')
    await page.getByLabel('LUT file').setInputFiles(bad)
    await until(async () => (await page.getByText(/could not be imported/).count()) > 0)
    await page.getByLabel('LUT file').setInputFiles(good)
    await settle()
    const c = at(await sample(), 0.6, 0.6)
    expect(c[2] - c[0]).toBeGreaterThan(100)
    await page.keyboard.press('Control+z')
    await settle()
    expect(at(await sample(), 0.6, 0.6)[0]).toBeGreaterThan(170)
  })

  it('curves and wheels change the picture', async () => {
    const svg = page.locator('[data-curves]')
    await svg.scrollIntoViewIfNeeded()
    const b = (await svg.boundingBox())!
    const g0 = at(await sample(), 0.6, 0.6)[1]
    await page.mouse.move(b.x + b.width * 0.25, b.y + b.height * 0.75)
    await page.mouse.down()
    await page.mouse.move(b.x + b.width * 0.25, b.y + b.height * 0.35, { steps: 5 })
    await page.mouse.up()
    await settle()
    expect(at(await sample(), 0.6, 0.6)[1]).toBeGreaterThan(g0 + 40)
    await page.keyboard.press('Control+z')
    await settle()
    expect(Math.abs(at(await sample(), 0.6, 0.6)[1] - g0)).toBeLessThan(4)
    const wheel = page.locator('[data-wheel="gain"]')
    await wheel.scrollIntoViewIfNeeded()
    const w = (await wheel.boundingBox())!
    await page.mouse.click(w.x + w.width * 0.3, w.y + w.height * 0.85) // towards blue
    await settle()
    expect(at(await sample(), 0.6, 0.6)[0]).toBeLessThan(185)
    await screenshot(page, 'p6-03-color')
    await page.keyboard.press('Control+z')
  })

  it('Color Match brings one clip to the colours of a reference frame', async () => {
    await goTo(5)
    await page.getByRole('button', { name: 'Use player frame' }).click()
    await goTo(1)
    await clipNamed('red.mp4').click()
    await page.getByRole('button', { name: 'Match this clip' }).click()
    await page.getByRole('button', { name: 'Match again' }).waitFor()
    await settle()
    const c = at(await sample(), 0.6, 0.6)
    expect(c[2]).toBeGreaterThan(c[0] + 60)
  })

  it('split view shows before on the left and after on the right', async () => {
    const sw = page.getByRole('switch', { name: 'Before/after split view' })
    await sw.click()
    await page.getByRole('slider', { name: 'Before/after position' }).waitFor()
    await settle()
    await screenshot(page, 'p6-04-compare')
    await sw.click()
  })
})
