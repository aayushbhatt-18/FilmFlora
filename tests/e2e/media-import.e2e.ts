import { mkdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { makeAudio, makeImage, makeTempDir, makeVideo, removeDir } from '../helpers/fixtures'
import { colourCount, screenPixels } from '../helpers/app'

/**
 * Phase 2 end-to-end: launches the built app, imports real files through the
 * real IPC + FFmpeg pipeline (only the native file picker is stubbed), and
 * checks the library, timeline and preview show real media.
 */

const ROOT = resolve(import.meta.dirname, '../..')
const SHOTS = process.env.E2E_SCREENSHOTS
let app: ElectronApplication
let page: Page
let dir: string
let userData: string
const files: Record<string, string> = {}

async function shot(name: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) })
}

/** Makes the next native "open" dialog return these paths. */
async function stubOpenDialog(paths: string[]) {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as typeof dialog.showOpenDialog
  }, paths)
}

beforeAll(async () => {
  dir = await makeTempDir('filmflora-e2e-')
  userData = join(dir, 'userData')
  await mkdir(userData)
  files.video = await makeVideo(join(dir, 'हिंदी वीडियो क्लिप.mp4'), { seconds: 4 })
  files.uhd = await makeVideo(join(dir, 'drone 4k.mp4'), { width: 3840, height: 2160, seconds: 2, fps: 25 })
  files.audio = await makeAudio(join(dir, 'music bed.wav'), 3)
  files.image = await makeImage(join(dir, 'still frame.png'), 800, 600)
  files.broken = join(dir, 'broken.mov')
  await writeFile(files.broken, 'not a video at all '.repeat(40))

  app = await electron.launch({
    args: [ROOT, `--user-data-dir=${userData}`],
    cwd: ROOT,
    env: { ...process.env, ELECTRON_RENDERER_URL: '' }
  })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.setViewportSize({ width: 1600, height: 960 }).catch(() => undefined)
})

afterAll(async () => {
  // Unsaved work would bring up the app's question; leave without it.
  await app?.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => undefined)
  await app?.close()
  await removeDir(dir)
})

describe('Phase 2 media import (Electron)', () => {
  it('starts on the welcome screen and opens a new project', async () => {
    await page.getByRole('button', { name: 'New Project', exact: true }).click()
    await expect.poll(() => page.getByText('Import media files').count()).toBeGreaterThan(0)
    await shot('01-empty-project')
  })

  it('reports FFmpeg as working', async () => {
    const info = await page.evaluate(() => window.filmflora.media.ffmpegInfo())
    expect(info.ffmpeg.ok).toBe(true)
    expect(info.ffprobe.ok).toBe(true)
  })

  it('imports real files via the File picker and shows a readable error for the broken one', async () => {
    await stubOpenDialog([files.video, files.uhd, files.audio, files.image, files.broken])
    await page.keyboard.press('Control+i')
    await expect.poll(() => page.getByText("1 file couldn't be imported").count(), { timeout: 30_000 }).toBe(1)
    await expect.poll(() => page.getByText("Can't read this file", { exact: true }).count()).toBe(1)
    await shot('02-import-report')
    await page.getByRole('button', { name: 'OK' }).click()
    for (const name of ['हिंदी वीडियो क्लिप.mp4', 'drone 4k.mp4', 'music bed.wav', 'still frame.png']) {
      await expect.poll(() => page.locator(`[title^="${name}"]`).count(), { timeout: 10_000 }).toBeGreaterThan(0)
    }
  })

  it('loads real thumbnails and filmstrips over the ffmedia protocol', async () => {
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            Array.from(document.querySelectorAll<HTMLImageElement>('img[src^="ffmedia://"]')).filter((i) => i.complete && i.naturalWidth > 0).length
          ),
        { timeout: 30_000 }
      )
      .toBeGreaterThanOrEqual(3)
    // Hover-scrub a video card: the filmstrip sprite becomes the background.
    const card = page.locator('[title^="हिंदी वीडियो क्लिप.mp4"]').first()
    const box = (await card.boundingBox())!
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.3)
    await expect.poll(() => page.evaluate(() => !!document.querySelector('[style*="strip.jpg"]')), { timeout: 15_000 }).toBe(true)
    await shot('03-media-library')
  })

  it('creates a proxy for 4K media automatically', async () => {
    await expect.poll(() => page.getByText('PROXY', { exact: true }).count(), { timeout: 60_000 }).toBe(1)
  })

  it('puts a title above the picture that would hide it', async () => {
    const where = await page.evaluate(() => {
      const s = () => window.__filmfloraPreview!.store.getState()
      const steps = s().past.length
      const top = s().sequence.tracks.find((t) => t.kind === 'video')!
      s().placeMediaAsset(s().media.find((m) => m.type === 'video')!, { time: 0, trackId: top.id })
      s().placeLibraryItem({ id: 'x', kind: 'title', name: 'On top', category: '', hue: 0 }, { time: 0 })
      const { tracks, clips } = s().sequence
      const row = (kind: string) => tracks.findIndex((t) => t.id === clips.find((c) => c.kind === kind)!.trackId)
      const out = { title: row('title'), video: row('video') }
      while (s().past.length > steps) s().undo()
      return out
    })
    expect(where.title).toBeLessThan(where.video)
  })

  it('adds media to the timeline with real filmstrips and waveforms', async () => {
    await page.locator('[title^="हिंदी वीडियो क्लिप.mp4"]').first().dblclick()
    await page.locator('[title^="music bed.wav"]').first().dblclick()
    await expect.poll(() => page.locator('[data-clip-id]').count()).toBeGreaterThanOrEqual(3) // video + linked audio + music
    await expect.poll(() => page.evaluate(() => document.querySelectorAll('[data-clip-id] [style*="strip.jpg"]').length), { timeout: 15_000 }).toBeGreaterThan(0)
    // Real waveform paths (not the seeded mock) on audio clips.
    await expect.poll(() => page.evaluate(() => Array.from(document.querySelectorAll('[data-clip-id] svg path')).filter((p) => (p.getAttribute('d') ?? '').length > 200).length)).toBeGreaterThanOrEqual(2)
  })

  it('shows a real decoded video frame in the preview', async () => {
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    // testsrc2 is colourful; a real frame has many distinct colours, the loading placeholder has one.
    // Checked on the real screen output of the canvas (WebGL2 or Canvas 2D).
    await expect.poll(async () => colourCount((await screenPixels(page)).data), { timeout: 20_000 }).toBeGreaterThan(40)
    await shot('04-timeline-preview')
  })

  it('snapshot rendering works with real frames drawn (sources not tainted)', async () => {
    const px = await page.evaluate(() => window.__filmfloraPreview!.sample(192, 108))
    expect(px).not.toBeNull()
    expect(colourCount(px!, 1)).toBeGreaterThan(40)
  })

  it('refuses ffmedia paths outside the cache and unknown media ids', async () => {
    const statuses = await page.evaluate(async () => {
      const get = (u: string) => fetch(u).then((r) => r.status, () => -1)
      return Promise.all([get('ffmedia://cache/..%2F..%2Fsecret/thumb.jpg'), get('ffmedia://media/media_00000000-0000-0000-0000-000000000000'), get('ffmedia://other/x')])
    })
    expect(statuses).toEqual([404, 404, 404])
  })

  it('serves byte ranges so video can seek', async () => {
    const r = await page.evaluate(async () => {
      const url = document.querySelector<HTMLImageElement>('img[src*="thumb.jpg"]')!.src
      const res = await fetch(url, { headers: { Range: 'bytes=0-9' } })
      return { status: res.status, len: (await res.arrayBuffer()).byteLength, range: res.headers.get('content-range') }
    })
    expect(r.status).toBe(206)
    expect(r.len).toBe(10)
    expect(r.range).toMatch(/^bytes 0-9\/\d+$/)
  })
})
