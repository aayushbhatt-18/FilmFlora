import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, screenshot } from '../helpers/app'
import { makeTempDir, removeDir } from '../helpers/fixtures'

/** Phase 7 end-to-end: titles, text animation, editing in the player, stickers, Lottie and subtitles. */

let app: ElectronApplication
let page: Page
let dir: string
const errors: string[] = []
const settle = (ms = 250) => new Promise((r) => setTimeout(r, ms))
async function until(fn: () => Promise<boolean>, timeout = 10_000) {
  const end = Date.now() + timeout
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('Timed out waiting for the app')
    await settle(60)
  }
}
const sample = () => page.evaluate(() => window.__filmfloraPreview!.sample(192, 108)!)
const lit = (px: number[]) => {
  let n = 0
  for (let i = 0; i < px.length; i += 4) if (px[i] + px[i + 1] + px[i + 2] > 90) n++
  return n
}
const diff = (a: number[], b: number[]) => a.reduce((n, v, i) => n + (Math.abs(v - b[i]) > 24 ? 1 : 0), 0)
const library = (name: string) => page.getByRole('tab', { name, exact: true }).first().click()
const category = (name: string) => page.getByRole('button', { name, exact: true }).first().click()
const card = (name: string) => page.locator('.ff-card').filter({ hasText: name }).first()
const clips = (kind: string) => page.locator(`[data-kind="${kind}"]`)
const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
async function toFrame(n: number) {
  await blur()
  await page.keyboard.press('Home')
  for (let i = 0; i < Math.floor(n / 10); i++) await page.keyboard.press('Shift+ArrowRight')
  for (let i = 0; i < n % 10; i++) await page.keyboard.press('ArrowRight')
  await settle(120)
}
async function clear() {
  await blur()
  await page.keyboard.press('Control+a')
  await page.keyboard.press('Delete')
  await page.keyboard.press('Home')
}

beforeAll(async () => {
  dir = await makeTempDir('filmflora-text-')
  ;({ app, page } = await launchApp(join(dir, 'userData')))
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.getByRole('button', { name: 'New Project', exact: true }).click()
}, 60_000)
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('Phase 7 titles, stickers and subtitles (Electron)', () => {
  it('shows real title cards in every category', async () => {
    await library('Titles')
    for (const c of ['Basic', 'Lower Thirds', 'Openers', 'Subtitles', 'Callouts', 'Social', 'End Credits', 'Curved Text']) {
      await category(c)
      await settle(150)
      await screenshot(page, `titles-${c.toLowerCase().replace(/\W+/g, '-')}`)
      const blank = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLCanvasElement>('.ff-card canvas')]
          .filter((c) => {
            const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data
            return !d.some((v, i) => i % 4 === 3 && v > 0)
          })
          .map((c) => c.dataset.preset)
      )
      expect(blank).toEqual([])
    }
  })

  it('places every title template and draws it in the picture', async () => {
    await library('Titles')
    const blank: string[] = []
    for (const c of ['Basic', 'Lower Thirds', 'Openers', 'Subtitles', 'Callouts', 'Social', 'End Credits', 'Curved Text']) {
      await category(c)
      const names = await page.locator('.ff-card > span').allTextContents()
      expect(names.length).toBeGreaterThan(4)
      for (const n of names) {
        await page.getByRole('button', { name: `Add ${n}`, exact: true }).click({ force: true })
        await toFrame(60)
        if (lit(await sample()) < 8) blank.push(n)
        await clear()
      }
    }
    expect(blank).toEqual([])
  }, 240_000)

  it('animates text in per character and loops', async () => {
    await library('Titles')
    await category('Basic')
    await card('Monospace').dblclick() // Typewriter over 1.2 s
    await toFrame(6)
    const early = lit(await sample())
    await toFrame(50)
    const late = lit(await sample())
    expect(late).toBeGreaterThan(early * 1.6)
    await page.getByRole('tab', { name: 'Animation', exact: true }).last().click()
    await page.getByRole('combobox').filter({ hasText: 'None' }).first().click()
    await page.getByRole('option', { name: 'Wave', exact: true }).click()
    await toFrame(60)
    const a = await sample()
    await toFrame(70)
    expect(diff(a, await sample())).toBeGreaterThan(60)
    await screenshot(page, 'title-loop')
    await clear()
  })

  it('edits text in place in the player', async () => {
    await library('Titles')
    await category('Popular')
    await card('Title Basic').dblclick()
    await toFrame(60)
    const box = (await page.locator('canvas[data-renderer]').boundingBox())!
    await page.mouse.dblclick(box.x + box.width / 2, box.y + box.height / 2)
    const field = page.getByRole('textbox', { name: 'Title text' })
    await field.waitFor()
    await page.keyboard.type('Edited here')
    await screenshot(page, 'title-inline-edit')
    await page.keyboard.press('Escape')
    await field.waitFor({ state: 'detached' })
    expect(await clips('title').first().textContent()).toContain('Edited here')
    // All typing is one undo step.
    await blur()
    await page.keyboard.press('Control+z')
    expect(await clips('title').first().textContent()).toContain('Your Title')
    await clear()
  })

  it('styles text from the Inspector: gradient, path, decoration', async () => {
    await library('Titles')
    await category('Popular')
    await card('Title Basic').dblclick()
    await toFrame(60)
    const plain = await sample()
    await page.getByRole('switch', { name: 'Enable Gradient' }).click()
    await settle()
    expect(diff(plain, await sample())).toBeGreaterThan(20)
    await page.getByText('Text on a Path').click()
    await page.getByRole('combobox').filter({ hasText: 'None' }).last().click()
    await page.getByRole('option', { name: 'Arc', exact: true }).click()
    await settle()
    expect(diff(plain, await sample())).toBeGreaterThan(200)
    await screenshot(page, 'title-arc')
    await clear()
  })

  it('draws animated stickers and recolours them', async () => {
    await library('Stickers')
    for (const c of ['Emoji', 'Arrows', 'Shapes', 'Callouts', 'Social', 'Seasonal']) {
      await category(c)
      await settle(120)
      await screenshot(page, `stickers-${c.toLowerCase()}`)
    }
    await category('Popular')
    await card('Fire').dblclick()
    await toFrame(10)
    const a = await sample()
    expect(lit(a)).toBeGreaterThan(100)
    await toFrame(25)
    expect(diff(a, await sample())).toBeGreaterThan(20)
    await clear()
  })

  it('imports a Lottie animation and rejects other files', async () => {
    const good = join(dir, 'square.json')
    const bad = join(dir, 'bad.json')
    const k = (v: unknown) => ({ a: 0, k: v })
    await writeFile(
      good,
      JSON.stringify({
        v: '5.7.0', fr: 30, ip: 0, op: 60, w: 200, h: 200, nm: 'sq', ddd: 0, assets: [],
        layers: [{
          ddd: 0, ind: 1, ty: 4, nm: 's', sr: 1, ip: 0, op: 60, st: 0, bm: 0,
          ks: { o: k(100), r: k(0), p: { a: 1, k: [{ t: 0, s: [40, 100, 0], i: { x: [1], y: [1] }, o: { x: [0], y: [0] } }, { t: 59, s: [160, 100, 0] }] }, a: k([0, 0, 0]), s: k([100, 100, 100]) },
          shapes: [{ ty: 'gr', nm: 'g', it: [{ ty: 'rc', d: 1, s: k([70, 70]), p: k([0, 0]), r: k(0) }, { ty: 'fl', c: k([1, 0.2, 0.2, 1]), o: k(100), r: 1 }, { ty: 'tr', p: k([0, 0]), a: k([0, 0]), s: k([100, 100]), r: k(0), o: k(100) }] }]
        }]
      })
    )
    await writeFile(bad, '{"hello":1}')
    await library('Stickers')
    await page.getByTestId('lottie-file').setInputFiles(bad)
    await page.getByText(/isn't a Lottie animation/).waitFor()
    await page.getByTestId('lottie-file').setInputFiles(good)
    await card('square').waitFor()
    await card('square').dblclick()
    await toFrame(2)
    const left = await sample()
    await screenshot(page, 'lottie')
    await toFrame(50)
    const right = await sample()
    const centre = (px: number[]) => {
      let x = 0
      let n = 0
      for (let i = 0; i < px.length; i += 4) if (px[i] > 150 && px[i + 1] < 120) {
        x += (i / 4) % 192
        n++
      }
      return n > 30 ? x / n : -1
    }
    expect(centre(left)).toBeGreaterThan(0)
    expect(centre(right)).toBeGreaterThan(centre(left) + 10)
    await clear()
  })

  it('imports, edits, restyles and exports subtitles', async () => {
    const srt = join(dir, 'talk.srt')
    await writeFile(srt, '1\n00:00:00,500 --> 00:00:02,000\nFirst line\n\n2\n00:00:02,000 --> 00:00:04,000\nSecond line\n\n3\n00:00:05,000 --> 00:00:06,000\nतीसरी पंक्ति\n')
    await library('Subtitles')
    await page.getByTestId('subtitle-file').setInputFiles(srt)
    await until(async () => (await page.locator('[data-cue]').count()) === 3)
    await toFrame(30)
    expect(lit(await sample())).toBeGreaterThan(10)
    expect(await page.locator('[data-cue][data-active="true"] textarea').inputValue()).toBe('First line')

    // The end can't run into the next subtitle; the start can move freely before it.
    const end1 = page.getByRole('textbox', { name: 'Subtitle 1 end' })
    await end1.fill('00:03,500')
    await end1.press('Enter')
    expect(await end1.inputValue()).toBe('00:02,000')
    const start1 = page.getByRole('textbox', { name: 'Subtitle 1 start' })
    await start1.fill('1.0')
    await start1.press('Enter')
    expect(await start1.inputValue()).toBe('00:01,000')

    await page.getByRole('textbox', { name: 'Subtitle 2 text' }).fill('Changed line')
    await page.getByRole('button', { name: 'Style' }).click()
    await screenshot(page, 'subtitle-style')
    await page.getByRole('menuitem', { name: 'Yellow Classic' }).click()
    await toFrame(40)
    const px = await sample()
    expect(px.some((v, i) => i % 4 === 0 && v > 200 && px[i + 2] < 160)).toBe(true)
    await screenshot(page, 'subtitles-panel')

    const out = join(dir, 'out.srt')
    await app.evaluate(({ dialog }, p) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog
    }, out)
    await page.getByRole('button', { name: 'More', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Export as SRT…' }).click()
    await page.getByText(/Subtitles saved to/).waitFor()
    const text = await readFile(out, 'utf8')
    expect(text).toContain('00:00:01,000 --> 00:00:02,000\nFirst line')
    expect(text).toContain('Changed line')
    expect(text).toContain('तीसरी पंक्ति')
  })

  it('logged no errors', () => expect(errors).toEqual([]))
})
