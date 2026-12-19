import { copyFile, mkdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { listVoices } from '../../src/main/ai/tts'
import { run } from '../../src/main/media/process'
import { launchApp, screenshot, until } from '../helpers/app'
import { bins, makeColorVideo, makeMovingObject, makeTempDir, removeDir } from '../helpers/fixtures'
import { haveModels, modelFiles } from '../helpers/models'

/** Phase 10 end to end: the AI tools in the built app, with the real models (see tests/helpers/models.ts). */

let app: ElectronApplication
let page: Page
let dir: string
const errors: string[] = []
const W = 160
const H = 90

const settle = (ms = 500) => new Promise((r) => setTimeout(r, ms))
const sample = (w = W, h = H) => page.evaluate(([a, b]) => window.__filmfloraPreview!.sample(a, b)!, [w, h])
const at = (px: number[], x: number, y: number) => {
  const i = (Math.floor(y * H) * W + Math.floor(x * W)) * 4
  return px.slice(i, i + 3)
}
const tab = (name: string) => page.getByRole('tab', { name, exact: true }).last().click()
const clips = () => page.evaluate(() => window.__filmfloraPreview!.store.getState().sequence.clips)
const place = (path: string, time: number) =>
  page.evaluate(([p, t]) => window.__filmfloraPreview!.store.getState().importMedia([p as string], { place: { time: t as number }, quiet: true }).then((a) => a[0].id), [path, time] as const)
const filmstrip = (id: string) => until(() => page.evaluate((i) => !!window.__filmfloraPreview!.store.getState().media.find((m) => m.id === i)?.filmstrip, id))
const seek = async (t: number) => {
  await page.evaluate((x) => window.__filmfloraPreview!.store.getState().seek(x), t)
  await settle()
}
const select = (ids: string[]) => page.evaluate((i) => window.__filmfloraPreview!.store.getState().selectClips(i), ids)
const fresh = () =>
  page.evaluate(() => {
    const s = window.__filmfloraPreview!.store.getState()
    s.pause()
    s.closeDialog()
    s.newProject('16:9')
  })
/** Opens a collapsed section of the Inspector. */
const open = (title: string) => page.locator('section').filter({ has: page.getByText(title, { exact: true }) }).locator('span', { hasText: title }).first().click()
/** Screen point of the player at fractions of the frame. */
const inPlayer = async (x: number, y: number): Promise<[number, number]> => {
  const b = (await page.locator('canvas[data-renderer]').boundingBox())!
  return [b.x + b.width * x, b.y + b.height * y]
}

/** Centre of the moving object of the fixture, as fractions. */
const objectAt = (t: number): [number, number] => [(200 + t * 220 + 80) / 1280, (280 + 120 * Math.sin(t * 2) + 80) / 720]
const menu = async (top: string, item: string) => {
  await page.locator('nav').getByRole('button', { name: top, exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

beforeAll(async () => {
  dir = await makeTempDir('filmflora-aiui-')
  const models = join(dir, 'user', 'Models')
  await mkdir(models, { recursive: true })
  // Everything except the subject model, which is downloaded for real below.
  for (const id of ['speech-tiny', 'portrait', 'object'] as const) if (haveModels(id)) for (const f of modelFiles(id)) await copyFile(f, join(models, basename(f)))
  ;({ app, page } = await launchApp(join(dir, 'user')))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await fresh()
}, 60_000)
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('scene detection and highlights', () => {
  let id = ''
  it('splits a clip exactly at its cuts', async () => {
    const out = join(dir, 'cuts.mp4')
    const parts = ['testsrc2=s=640x360:r=30:d=2', 'mandelbrot=s=640x360:r=30:end_scale=0.3,trim=duration=1.5', 'gradients=s=640x360:r=30:d=2:speed=0.02:seed=3', 'smptebars=s=640x360:r=30:d=1.5']
    await run(bins().ffmpeg, ['-v', 'error', '-y', ...parts.flatMap((p) => ['-f', 'lavfi', '-i', p]), '-filter_complex', `${parts.map((_, i) => `[${i}]setsar=1,format=yuv420p[v${i}]`).join(';')};[v0][v1][v2][v3]concat=n=4`, '-c:v', 'libx264', '-preset', 'ultrafast', out])
    id = await place(out, 0)
    await filmstrip(id)
    await menu('Tools', 'Scene Detection')
    await until(async () => (await page.getByTestId('scene-count').textContent()) === '4 scenes')
    await screenshot(page, 'ai-scenes')
    await page.getByRole('button', { name: 'Split at Scenes' }).click()
    const c = (await clips()).sort((a, b) => a.start - b.start)
    expect(c.map((x) => Math.round(x.start * 30))).toEqual([0, 60, 105, 165])
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().undo())
    expect(await clips()).toHaveLength(1)
  })
  it('keeps only the liveliest parts', async () => {
    await menu('Tools', 'Auto Highlight')
    const n = page.getByLabel('Highlight length')
    await n.fill('3')
    await n.press('Enter')
    await until(async () => /moment/.test((await page.getByTestId('highlight-count').textContent()) ?? ''))
    await screenshot(page, 'ai-highlight')
    await page.getByRole('button', { name: 'Keep Highlights' }).click()
    const c = await clips()
    const total = c.reduce((s, x) => s + x.duration, 0)
    expect(total).toBeGreaterThan(2)
    expect(total).toBeLessThan(4)
    // Still gradients and bars are the dull parts.
    expect(c.every((x) => x.sourceIn < 3.6)).toBe(true)
  })
})

describe.skipIf(!haveModels('object'))('smart cutout', () => {
  it('cuts out the clicked object and follows it', async () => {
    await fresh()
    const blue = await makeColorVideo(join(dir, 'blue.mp4'), '0x2040C0')
    const obj = await makeMovingObject(join(dir, 'object.mp4'), '200+t*220', '280+120*sin(t*2)')
    await filmstrip(await place(blue, 0))
    await filmstrip(await place(obj, 0))
    await select([(await clips()).find((c) => c.name === 'object.mp4')!.id])
    await seek(1.5)
    await tab('Video')
    await open('Smart Cutout')
    const sw = page.getByRole('switch', { name: 'Enable Smart Cutout' })
    await sw.scrollIntoViewIfNeeded()
    await sw.click()
    const [x, y] = objectAt(1.5)
    for (const [dx, dy] of [[0, 0], [-0.04, 0.07], [0.04, -0.07]]) await page.mouse.click(...(await inPlayer(x + dx, y + dy)))
    await until(() => page.locator('svg[data-tool="cut"][data-ready="true"]').isVisible())
    await screenshot(page, 'ai-cut-tool')
    await page.getByRole('button', { name: 'Cut Out', exact: true }).click()
    const isBlue = (p: number[]) => p[2] > 150 && p[0] < 70 && p[1] < 100
    await until(async () => isBlue(at(await sample(), 0.95, 0.1)), 60_000)
    await seek(2.5)
    const px = await sample()
    expect(isBlue(at(px, 0.95, 0.1))).toBe(true)
    expect(isBlue(at(px, 0.05, 0.9))).toBe(true)
    expect(isBlue(at(px, ...objectAt(2.5)))).toBe(false)
    await screenshot(page, 'ai-cutout')
  })
  it('blurs only the background', async () => {
    await page.getByRole('button', { name: 'Add Blurred Background' }).click()
    const c = await clips()
    expect(c.find((x) => x.name.endsWith('(Background)'))!.props).toMatchObject({ smartCutout: false })
    expect(c).toHaveLength(3)
    await settle()
    expect(at(await sample(), 0.95, 0.1)[2]).not.toBe(192)
    await screenshot(page, 'ai-blur-background')
  })
})

describe.skipIf(!haveModels('portrait'))('AI portrait', () => {
  it('removes the background behind a person', async () => {
    await fresh()
    const file = join(dir, 'person.mp4')
    await run(bins().ffmpeg, ['-v', 'error', '-y', '-loop', '1', '-t', '2', '-r', '30', '-i', join(__dirname, '../helpers/person.png'), '-vf', 'scale=1280:720,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', file])
    await filmstrip(await place(join(dir, 'blue.mp4'), 0))
    await filmstrip(await place(file, 0))
    await select([(await clips()).find((c) => c.name === 'person.mp4')!.id])
    await seek(1)
    const before = at(await sample(), 0.5, 0.35)
    // From the library: shows the section in the Inspector.
    await tab('Video')
    await open('AI Portrait')
    const sw = page.getByRole('switch', { name: 'Enable AI Portrait' })
    await sw.scrollIntoViewIfNeeded()
    await sw.click()
    await until(async () => at(await sample(), 0.92, 0.3)[2] > 150 && at(await sample(), 0.92, 0.3)[0] < 70, 60_000)
    const face = at(await sample(), 0.5, 0.35)
    for (let i = 0; i < 3; i++) expect(Math.abs(face[i] - before[i])).toBeLessThan(12)
    await screenshot(page, 'ai-portrait')
  })
})

describe.skipIf(!haveModels('speech-tiny'))('speech', () => {
  it('speaks text and captions it again', async () => {
    await fresh()
    if ((await listVoices()).length === 0) return
    await menu('Tools', 'Text to Speech')
    await page.getByLabel('Text to speak').fill('Welcome to the video editor. Today we will cut a clip, add some music, and export the result.')
    await until(() => page.getByRole('button', { name: 'Add Voiceover' }).isEnabled())
    await screenshot(page, 'ai-speech')
    await page.getByRole('button', { name: 'Add Voiceover' }).click()
    await until(async () => (await clips()).some((c) => c.kind === 'audio'))
    await menu('Tools', 'Auto Captions')
    await screenshot(page, 'ai-captions')
    await page.getByRole('button', { name: 'Create Captions' }).click()
    await until(async () => (await clips()).some((c) => c.kind === 'title'), 90_000)
    const text = (await clips()).filter((c) => c.kind === 'title').sort((a, b) => a.start - b.start).map((c) => String(c.props.text)).join(' ').replace(/\s+/g, ' ').toLowerCase()
    expect(text).toContain('today we will cut a clip, add some music')
    await screenshot(page, 'ai-captions-done')
  })
})

describe.skipIf(!process.env['FILMFLORA_TEST_MODELS'])('auto reframe with a model download', () => {
  it('offers the missing model, downloads it, and follows the subject', async () => {
    await fresh()
    await filmstrip(await place(join(dir, 'object.mp4'), 0))
    await menu('Tools', 'Auto Reframe')
    const card = page.getByTestId('model-subject')
    expect(await page.getByRole('button', { name: 'Reframe Project' }).isEnabled()).toBe(false)
    await screenshot(page, 'ai-model-download')
    await card.getByRole('button', { name: /Download Model/ }).click()
    await until(() => page.getByRole('button', { name: 'Reframe Project' }).isEnabled(), 90_000)
    expect((await stat(join(dir, 'user', 'Models', 'u2netp.onnx'))).size).toBeGreaterThan(4e6)
    await page.getByRole('button', { name: 'Reframe Project' }).click()
    await until(() => page.evaluate(() => window.__filmfloraPreview!.store.getState().sequence.aspect === '9:16'), 60_000)
    const c = (await clips())[0]
    expect(Number(c.props.scale)).toBeGreaterThan(300)
    // The virtual camera moves with the object: it stays near the middle of the picture.
    const keys = c.keyframes.posX!
    expect(keys.length).toBeGreaterThan(1)
    const pw = 1920 * (1920 / 1080)
    for (const t of [0.7, 1.5, 2.3]) {
      const i = keys.findIndex((k) => k.t >= t)
      const [p, q] = [keys[i - 1], keys[i]]
      const pos = Number(p.v) + ((Number(q.v) - Number(p.v)) * (t - p.t)) / (q.t - p.t)
      const x = (objectAt(t)[0] - 0.5) * pw + pos
      expect(Math.abs(x), `object at ${t}`).toBeLessThan(300)
    }
    await seek(1.5)
    await screenshot(page, 'ai-reframe')
  })
  it('lists the models in Preferences and removes one', async () => {
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().openDialog('preferences'))
    await page.getByRole('tab', { name: 'AI Models' }).click()
    await screenshot(page, 'ai-models')
    await page.getByTestId('model-row-subject').getByRole('button', { name: 'Remove' }).click()
    await until(() => page.getByTestId('model-row-subject').getByRole('button', { name: /Download/ }).isVisible())
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().closeDialog())
  })
})

it('logs no errors', () => expect(errors).toEqual([]))
