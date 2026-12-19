import { readdir, rename } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_EXPORT, type ExportSettings } from '@shared/export'
import { run } from '../../src/main/media/process'
import { type Graphics, graphics, launchApp, NO_CARD, screenshot, until } from '../helpers/app'
import { bins, decodeFrame, makeTempDir, makeVideo, probeStreams, removeDir } from '../helpers/fixtures'

/** Phase 11 end to end: what is exported is what the preview shows, for every format, with cancel and queue. */

let app: ElectronApplication
let page: Page
let dir: string
let out: string
const errors: string[] = []
const W = 320
const H = 180

const settle = (ms = 500) => new Promise((r) => setTimeout(r, ms))
/** As one string: eight million separate numbers take the slowest test computers half a minute per picture. */
const sample = async (w = W, h = H) => {
  const url = await page.evaluate(async ([a, b]) => {
    const px = new Blob([new Uint8Array(window.__filmfloraPreview!.sample(a, b)!)])
    return new Promise<string>((done) => {
      const r = new FileReader()
      r.onload = () => done(r.result as string)
      r.readAsDataURL(px)
    })
  }, [w, h])
  return Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
}
const place = (path: string, time: number) =>
  page.evaluate(([p, t]) => window.__filmfloraPreview!.store.getState().importMedia([p as string], { place: { time: t as number }, quiet: true }).then((a) => a[0].id), [path, time] as const)
const filmstrip = (id: string) => until(() => page.evaluate((i) => !!window.__filmfloraPreview!.store.getState().media.find((m) => m.id === i)?.filmstrip, id))
const seek = async (t: number) => {
  await page.evaluate((x) => window.__filmfloraPreview!.store.getState().seek(x), t)
  await settle()
}
const fresh = () =>
  page.evaluate(() => {
    const s = window.__filmfloraPreview!.store.getState()
    s.pause()
    s.closeDialog()
    s.newProject('16:9')
  })

type Store = NonNullable<Window['__filmfloraPreview']>['store']
const edit = (fn: string) => page.evaluate((f) => (new Function('s', f) as (s: unknown) => void)((window.__filmfloraPreview!.store as Store).getState()), fn)
const jobs = () => page.locator('[data-testid="export-job"]')
/** Exports through the dialog with the given remembered settings; returns the file's path. */
async function exportAs(name: string, p: Partial<ExportSettings>): Promise<string> {
  const settings = { ...DEFAULT_EXPORT, ...p }
  await page.evaluate(([s, f]) => localStorage.setItem('filmflora.pref.export', JSON.stringify({ settings: s, folder: f })), [settings, out] as const)
  await page.evaluate(() => window.__filmfloraPreview!.store.getState().openDialog('export'))
  const local = page.getByRole('button', { name: 'Local', exact: true })
  await local.click()
  // The dialog starts with the project's frame rate.
  if (settings.fps !== 30 && settings.format !== 'gif') {
    await page.getByRole('combobox').filter({ hasText: 'fps' }).click()
    await page.getByRole('option', { name: `${settings.fps} fps` }).click()
  }
  await page.getByLabel('File name').fill(name)
  const n = await jobs().count()
  await page.getByRole('button', { name: 'Export', exact: true }).last().click()
  await until(async () => (await jobs().count()) > n)
  const job = jobs().last()
  await until(async () => !['waiting', 'running'].includes((await job.getAttribute('data-status'))!), 110_000)
  expect(await job.getAttribute('data-status'), (await job.textContent()) ?? '').toBe('done')
  await page.evaluate(() => window.__filmfloraPreview!.store.getState().closeDialog())
  return join(out, (await readdir(out)).find((f) => f.startsWith(name))!)
}
/** Average difference per channel between two RGBA pictures. */
const difference = (file: Uint8Array, rgba: Uint8Array) => {
  let sum = 0
  for (let i = 0; i < W * H; i++) for (let c = 0; c < 3; c++) sum += Math.abs(file[i * 4 + c] - rgba[i * 4 + c])
  return sum / (W * H * 3)
}

beforeAll(async () => {
  dir = await makeTempDir('filmflora-exp-')
  out = join(dir, 'Exports ünï')
  ;({ app, page } = await launchApp(join(dir, 'user')))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await fresh()
  // HD and SD footage (different colour conversions), effects, a transition, a title, keyframes and reversed play.
  const hd = join(dir, 'hd.mp4')
  const sd = join(dir, 'sd.mp4')
  await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', '-shortest', hd])
  await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=640x480:r=25:d=4:speed=0.05:seed=5,drawgrid=w=80:h=80:c=white', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '12', sd])
  await filmstrip(await place(hd, 0))
  await filmstrip(await place(sd, 4))
  await edit(`
    s.edit((q) => {
      const [a, b] = q.clips.filter((c) => c.kind === 'video').sort((x, y) => x.start - y.start)
      return { clips: q.clips.map((c) => c === a ? { ...c, effects: [...c.effects, { presetId: 'gaussian-haze', name: 'x', category: 'effect' }], props: { ...c.props, 'fx.gaussian-haze.radius': 3, contrast: 20 }, keyframes: { posX: [{ id: 'k1', t: 0, v: -200, easing: 'linear' }, { id: 'k2', t: 3, v: 200, easing: 'linear' }] } }
        : c === b ? { ...c, reversed: true, transitionIn: { presetId: 'cross-dissolve', name: 'Cross Dissolve', duration: 1 }, props: { ...c.props, saturation: 30 } } : c) }
    })
    s.seek(1)
    s.placeLibraryItem({ kind: 'title', id: 'basic/headline', name: 'Headline' }, { time: 1 })`)
}, 120_000)
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('export', () => {
  let card: Graphics
  beforeEach(async ({ skip }) => {
    card ??= await graphics(page)
    skip(card === 'none', NO_CARD)
  })
  it('writes the same pictures the preview shows', async () => {
    const file = await exportAs('parity', { rate: { mode: 'quality', level: 'Best' }, hardware: false })
    const p = await probeStreams(file)
    expect([p.width, p.height, p.codecs]).toEqual([1920, 1080, ['h264', 'aac']])
    expect(p.duration).toBeCloseTo(8, 1)
    for (const n of [0, 30, 75, 108, 119, 121, 130, 170, 239]) {
      await seek(n / 30)
      await settle(400)
      const d = difference(await decodeFrame(file, n, W, H), await sample())
      expect(d, `frame ${n}`).toBeLessThan(card === 'virtual' ? 5 : 4)
    }
  })
  it('matches the preview at full size, colours included', async () => {
    const file = join(out, 'parity.mp4')
    for (const n of [30, 112, 121, 239]) {
      await seek(n / 30)
      await settle(400)
      const a = await decodeFrame(file, n, 1920, 1080)
      const b = await sample(1920, 1080)
      expect(b.length).toBe(a.length)
      let sum = 0
      let off = 0
      for (let i = 0; i < a.length; i++) {
        if (i % 4 === 3) continue
        const d = Math.abs(a[i] - b[i])
        sum += d
        if (d > 16) off++
      }
      const px = 1920 * 1080 * 3
      expect(sum / px, `frame ${n}`).toBeLessThan(2.5)
      expect(off / px, `frame ${n}: clearly different pixels`).toBeLessThan(0.03)
    }
  })
  it('encodes on the graphics card when there is one', async () => {
    const file = await exportAs('gpu', { codec: 'h265' })
    expect((await probeStreams(file)).codecs).toEqual(['hevc', 'aac'])
  })
  it('writes the other formats', async () => {
    expect((await probeStreams(await exportAs('webm', { format: 'webm', codec: 'vp9', size: 480 }))).codecs).toEqual(['vp9', 'opus'])
    const gif = await probeStreams(await exportAs('gif', { format: 'gif', size: 480, fps: 15 }))
    expect(gif.codecs).toEqual(['gif'])
    expect((await probeStreams(await exportAs('pro', { format: 'mov', codec: 'prores', size: 720 }))).codecs).toEqual(['prores', 'pcm_s16le'])
    expect((await probeStreams(await exportAs('mp3', { format: 'mp3' }))).duration).toBeCloseTo(8, 0)
    const square = await probeStreams(await exportAs('square', { size: { width: 600, height: 600 }, fps: 60 }))
    expect([square.width, square.height]).toEqual([600, 600])
  })
  it('exports only the in/out range', async () => {
    await edit('s.seek(1); s.markIn()')
    await edit('s.seek(2); s.markOut()')
    const p = await probeStreams(await exportAs('range', { size: 480 }))
    expect(p.duration).toBeCloseTo(1, 1)
    await edit('s.clearInOut()')
  })
  it('cancels without leaving a file, and runs the next one', async () => {
    const before = await readdir(out)
    await page.evaluate(([f]) => localStorage.setItem('filmflora.pref.export', JSON.stringify({ folder: f })), [out])
    await edit("s.openDialog('export')")
    await page.getByRole('button', { name: 'Local', exact: true }).click()
    await screenshot(page, 'export-dialog')
    for (const name of ['stopped', 'next']) {
      await page.getByRole('button', { name: 'Local', exact: true }).click()
      await page.getByLabel('File name').fill(name)
      await page.getByRole('button', { name: 'Export', exact: true }).last().click()
      await page.getByTestId('export-job').last().waitFor()
    }
    const job = (name: string) => jobs().filter({ hasText: name })
    await until(async () => /Rendering/.test((await job('stopped').textContent()) ?? ''))
    await screenshot(page, 'export-queue')
    await job('stopped').getByRole('button', { name: 'Cancel export' }).click()
    await until(async () => (await job('stopped').getAttribute('data-status')) === 'canceled')
    await until(async () => (await job('next').getAttribute('data-status')) === 'done', 60_000)
    expect((await readdir(out)).filter((f) => !before.includes(f))).toEqual(['next.mp4'])
    await page.getByRole('button', { name: 'Social Media' }).click()
    await page.getByRole('button', { name: /TikTok/ }).click()
    await screenshot(page, 'export-social')
    await edit('s.closeDialog()')
  })
  it('renders a preview and plays it', async () => {
    await page.getByRole('button', { name: 'Render preview' }).click()
    const v = page.locator('[role="dialog"] video')
    await v.waitFor({ timeout: 60_000 })
    await until(() => v.evaluate((e: HTMLVideoElement) => e.videoWidth === 1280 && e.currentTime > 0.2))
    await screenshot(page, 'export-rendered')
    await edit('s.closeDialog()')
  })
  it('explains what went wrong when a file has disappeared', async () => {
    await edit('s.newProject("16:9")')
    const gone = await makeVideo(join(dir, 'gone.mp4'), { seconds: 1 })
    await filmstrip(await place(gone, 0))
    await settle(1500)
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().seek(0))
    await until(() => rename(gone, join(dir, 'moved.mp4')).then(() => true, () => false))
    await edit("s.openDialog('export')")
    await page.getByRole('button', { name: 'Local', exact: true }).click()
    await page.getByRole('button', { name: 'Export', exact: true }).last().click()
    await until(async () => (await jobs().last().getAttribute('data-status')) === 'failed', 40_000)
    expect(await jobs().last().textContent()).toContain('"gone.mp4" is missing')
    expect((await readdir(out)).some((f) => f.includes('partial'))).toBe(false)
    await edit('s.closeDialog()')
  })
})

it('logs no errors', () => expect(errors.filter((e) => !/Failed to load resource/.test(e))).toEqual([]))
