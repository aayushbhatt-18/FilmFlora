import { stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { colourCount, type Graphics, graphics, launchApp, NO_CARD, screenPixels, screenshot, stubOpenDialog } from '../helpers/app'
import { decodeFrame, frameDiff, makeTempDir, makeVideo, probeStreams, removeDir } from '../helpers/fixtures'

/**
 * Phase 4 end-to-end: the real WebGL2 compositor, video decoding and Web
 * Audio playback in the built app, with real 1080p media.
 *
 * Frame accuracy is checked against frames decoded by FFmpeg itself; A/V sync
 * is measured from every presented video frame's timestamp against the audio
 * output clock; performance numbers are logged for the report.
 */

let app: ElectronApplication
let page: Page
let dir: string
let fileA: string
const FPS = 30
// Frame comparisons at 480×270 (sequence is 1920×1080).
const SW = 480
const SH = 270

type Stats = {
  renderer: string
  fps: number
  frameIntervalMs: { p50: number; p95: number; max: number }
  renderMs: { p50: number; p95: number }
  uploads: number
  video: { presented: number; pool: number; driftMs: { p50: number; p95: number; max: number; samples: number } }
  audio: { level: number; state: string; sampleRate: number; outputLatency: number; baseLatency: number }
}

const stats = (): Promise<Stats> => page.evaluate(() => window.__filmfloraPreview!.read() as unknown as Stats)
const resetStats = () => page.evaluate(() => window.__filmfloraPreview!.reset())
const sample = () => page.evaluate(([w, h]) => window.__filmfloraPreview!.sample(w, h)!, [SW, SH])
const playheadSeconds = async () => {
  const tc = (await page.locator('span.text-accent.font-mono, .text-accent').filter({ hasText: /^\d\d:\d\d:\d\d:\d\d$/ }).first().textContent())!
  const [h, m, s, f] = tc.split(':').map(Number)
  return h * 3600 + m * 60 + s + f / FPS
}

async function until(fn: () => Promise<boolean>, timeout = 30_000) {
  const end = Date.now() + timeout
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('Timed out waiting for the app')
    await new Promise((r) => setTimeout(r, 100))
  }
}

/**
 * Which source frame of file A the preview shows: compares the composited
 * frame with FFmpeg-decoded candidates n−2…n+2 and returns the best match.
 */
async function shownFrame(expected: number): Promise<{ best: number; diffs: Record<number, number> }> {
  const diffs: Record<number, number> = {}
  // Wait until the decoder has settled on a frame (two identical samples in a row).
  let prev = await sample()
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 100))
    const cur = await sample()
    if (frameDiff(prev, cur) < 0.01) break
    prev = cur
  }
  for (let n = Math.max(0, expected - 2); n <= expected + 2; n++) diffs[n] = frameDiff(prev, await decodeFrame(fileA, n, SW, SH))
  const best = Number(Object.entries(diffs).sort((a, b) => a[1] - b[1])[0][0])
  return { best, diffs }
}

async function playFor(ms: number, during?: () => Promise<void>): Promise<Stats> {
  // Space on a focused control (dropdown, button) would activate it instead of playing.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await resetStats()
  await page.keyboard.press('Space')
  await new Promise((r) => setTimeout(r, ms / 2))
  await during?.()
  await new Promise((r) => setTimeout(r, ms / 2))
  const s = await stats()
  await page.keyboard.press('Space')
  return s
}

const report: string[] = []
let card: Graphics = 'card'
/** Sound and picture stay within one frame (three on a virtual graphics card). */
const maxDrift = () => ((card === 'virtual' ? 3 : 1) * 1000) / FPS

beforeAll(async () => {
  dir = await makeTempDir('filmflora-pv-')
  fileA = await makeVideo(join(dir, 'layer a.mp4'), { width: 1920, height: 1080, seconds: 10, fps: FPS })
  const fileB = await makeVideo(join(dir, 'layer b.mp4'), { width: 1920, height: 1080, seconds: 10, fps: FPS, audio: false })
  const fileC = await makeVideo(join(dir, 'layer c.mp4'), { width: 1280, height: 720, seconds: 10, fps: FPS, audio: false })
  ;({ app, page } = await launchApp(join(dir, 'userData')))
  card = await graphics(page)
  await page.getByRole('button', { name: 'New Project', exact: true }).click()
  await stubOpenDialog(app, [fileA, fileB, fileC])
  await page.keyboard.press('Control+i')
  // Wait for import and for the conformed audio of A (the waveform job also writes it).
  await until(async () => (await page.locator('[title^="layer c.mp4"]').count()) > 0)
  await page.locator('[title^="layer a.mp4"]').first().dblclick()
  await until(async () => (await page.locator('[data-clip-id]').count()) === 2)
  await until(async () => (await page.locator('[data-kind="audio"] svg path').count()) > 0, 60_000)
}, 180_000)

afterAll(async () => {
  if (report.length) console.log(`\n=== Phase 4 preview measurements ===\n${report.join('\n')}\n`)
  await app?.close()
  await removeDir(dir)
})

describe('Phase 4 preview and playback (Electron)', () => {
  it('renders the preview with the WebGL2 compositor', async () => {
    await expect.poll(() => page.locator('canvas[data-renderer]').getAttribute('data-renderer')).toBe('webgl2')
    await expect.poll(async () => colourCount((await screenPixels(page)).data), { timeout: 20_000 }).toBeGreaterThan(40)
  })

  it('shows the exact source frame when paused, stepped or seeked', async () => {
    await page.keyboard.press('Home')
    for (const n of [0, 1, 2, 17, 45]) {
      await page.keyboard.press('Home')
      for (let i = 0; i < n; i++) await page.keyboard.press('ArrowRight')
      const { best, diffs } = await shownFrame(n)
      expect(best, `frame ${n}: ${JSON.stringify(diffs)}`).toBe(n)
    }
  })

  it('plays audio and keeps video locked to the audio clock', async ({ skip }) => {
    skip(card === 'none', NO_CARD)
    await page.keyboard.press('Home')
    let level = 0
    const s = await playFor(4000, async () => {
      level = (await stats()).audio.level
    })
    report.push(`1 layer 1080p30: paint ${s.fps.toFixed(1)} fps, video frames presented ${s.video.presented} in 4 s, A/V drift p50 ${s.video.driftMs.p50.toFixed(1)} ms / p95 ${s.video.driftMs.p95.toFixed(1)} ms / max ${s.video.driftMs.max.toFixed(1)} ms, audio ${s.audio.state} @ ${s.audio.sampleRate} Hz, output latency ${(s.audio.outputLatency * 1000).toFixed(1)} ms, level ${level.toFixed(3)}`)
    expect(s.audio.state).toBe('running')
    expect(level).toBeGreaterThan(0.02) // the 440 Hz sine (FFmpeg default amplitude ⅛) measures ≈ 0.05 RMS
    const frames = card === 'virtual' ? 60 : 100 // ≈ 30 fps × 4 s
    expect(s.video.presented).toBeGreaterThan(frames)
    expect(s.video.driftMs.samples).toBeGreaterThan(frames)
    expect(s.video.driftMs.p95).toBeLessThan(maxDrift())
    // Silence once paused.
    await new Promise((r) => setTimeout(r, 300))
    expect((await stats()).audio.level).toBeLessThan(0.005)
  })

  it('pauses on the exact frame for the playhead', async ({ skip }) => {
    skip(card === 'none', NO_CARD)
    const t = await playheadSeconds()
    expect(t).toBeGreaterThan(3.3)
    expect(t).toBeLessThan(4.6)
    const n = Math.floor(t * FPS + 1e-6)
    const { best, diffs } = await shownFrame(n)
    expect(best, JSON.stringify(diffs)).toBe(n)
  })

  it('stays in sync and frame-accurate at 2× speed', async ({ skip }) => {
    skip(card === 'none', NO_CARD)
    await page.locator('[data-kind="video"]').first().click()
    await page.getByRole('tab', { name: 'Speed' }).click()
    await page.getByRole('spinbutton', { name: 'Speed value' }).fill('2')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Home')
    const s = await playFor(2000)
    report.push(`2× speed: video frames presented ${s.video.presented} in 2 s, drift p50 ${s.video.driftMs.p50.toFixed(1)} / p95 ${s.video.driftMs.p95.toFixed(1)} ms, first ${JSON.stringify(s.video.firstDriftMs)}`)
    expect(s.video.driftMs.p95).toBeLessThan(maxDrift())
    const t = await playheadSeconds()
    const n = Math.floor(2 * t * FPS + 1e-6)
    const { best, diffs } = await shownFrame(n)
    expect(best, JSON.stringify(diffs)).toBe(n)
  })

  it('plays reversed clips (frame-accurate when paused, audio reversed)', async ({ skip }) => {
    skip(card === 'none', NO_CARD)
    await page.getByRole('switch', { name: 'Reverse' }).click()
    // At 2×, the 10 s file is 5 s long; reversed, timeline time t shows source 10 − 2t.
    await page.keyboard.press('Home')
    for (let i = 0; i < 15; i++) await page.keyboard.press('ArrowRight') // 0.5 s
    const { best, diffs } = await shownFrame(Math.floor((10 - 1) * FPS + 1e-6))
    expect(best, JSON.stringify(diffs)).toBe(270)
    let level = 0
    const s = await playFor(1500, async () => {
      level = (await stats()).audio.level
    })
    report.push(`reversed 2×: paint ${s.fps.toFixed(1)} fps, GPU uploads ${s.uploads}, audio level ${level.toFixed(3)} (reverse uses seek-per-frame decoding)`)
    expect(level).toBeGreaterThan(0.02)
    // Back to 1×, forward.
    await page.getByRole('switch', { name: 'Reverse' }).click()
    await page.getByRole('spinbutton', { name: 'Speed value' }).fill('1')
    await page.keyboard.press('Enter')
  })

  it('composites 3 layers of 1080p with 2 effects at full quality, smoothly', async ({ skip }) => {
    skip(card === 'none', NO_CARD)
    await page.keyboard.press('Home')
    for (const name of ['layer b.mp4', 'layer c.mp4']) {
      await page.locator(`[title^="${name}"]`).first().dblclick()
    }
    await until(async () => (await page.locator('[data-kind="video"]').count()) === 3)
    // Timeline clips by name (the DOM lists the top track first).
    const clipNamed = (n: string) => page.locator(`[data-kind="video"][aria-label^="${n}"]`)
    const a = clipNamed('layer a.mp4')
    const b = clipNamed('layer b.mp4')
    const c = clipNamed('layer c.mp4')
    // Picture-in-picture layout: B and C scaled down and moved so all three are visible.
    const setProp = async (label: string, v: string) => {
      await page.getByRole('spinbutton', { name: `${label} value` }).fill(v)
      await page.keyboard.press('Enter')
    }
    await b.click()
    await page.getByRole('tab', { name: 'Video' }).click()
    await setProp('Scale', '45')
    await setProp('Position X', '420')
    await setProp('Position Y', '-220')
    await c.click()
    await setProp('Scale', '40')
    await setProp('Position X', '-460')
    await setProp('Position Y', '240')
    await setProp('Rotation', '8')
    await setProp('Opacity', '85')
    // Two effects: a blur on the bottom layer, a colour filter on the middle one.
    await a.click()
    await page.getByRole('tab', { name: 'Effects' }).click()
    await page.getByRole('button', { name: 'Add Gaussian Haze' }).click()
    await b.click()
    await page.getByRole('tab', { name: 'Filters' }).click()
    await page.getByRole('button', { name: 'Add Cine Teal' }).click()
    await page.keyboard.press('Home')
    await new Promise((r) => setTimeout(r, 800))
    await screenshot(page, '06-three-layers')
    // All three layers are on screen: B's area shows B (its own bars), not the layer underneath.
    expect(colourCount((await screenPixels(page)).data)).toBeGreaterThan(60)

    // Measure at true 1080p: preview zoom 100% renders the canvas at the sequence resolution.
    await page.getByRole('combobox').filter({ hasText: 'Fit' }).click()
    await page.getByRole('option', { name: '100%' }).click()
    await expect.poll(() => page.locator('canvas[data-renderer]').getAttribute('width')).toBe('1920')

    const s = await playFor(5000)
    report.push(
      `3 layers 1080p + blur + filter, rendered at ${await page.locator('canvas[data-renderer]').getAttribute('width')}×${await page.locator('canvas[data-renderer]').getAttribute('height')}: paint ${s.fps.toFixed(1)} fps, frame interval p95 ${s.frameIntervalMs.p95.toFixed(1)} ms, render CPU p50 ${s.renderMs.p50.toFixed(2)} / p95 ${s.renderMs.p95.toFixed(2)} ms, video frames presented ${s.video.presented} in 5 s (3 decoders), drift p95 ${s.video.driftMs.p95.toFixed(1)} ms`
    )
    expect(s.fps).toBeGreaterThan(card === 'virtual' ? 24 : 29)
    expect(s.video.presented).toBeGreaterThan(3 * 30 * 5 * (card === 'virtual' ? 0.6 : 0.85))
    expect(s.video.driftMs.p95).toBeLessThan(maxDrift())
    await page.getByRole('combobox').filter({ hasText: '100%' }).click()
    await page.getByRole('option', { name: 'Fit' }).click()
  })

  it('saves a full-resolution snapshot rendered by the same compositor', async () => {
    const out = join(dir, 'snap.png')
    await app.evaluate(({ dialog }, p) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog
    }, out)
    await page.getByRole('button', { name: 'Snapshot (save frame as PNG)' }).click()
    await until(() => stat(out).then(() => true, () => false))
    const p = await probeStreams(out)
    expect([p.width, p.height]).toEqual([1920, 1080])
  })

  it('falls back to the Canvas 2D renderer when GPU acceleration is off', async () => {
    await page.getByRole('button', { name: 'Preferences' }).click()
    await page.getByRole('tab', { name: 'Performance' }).click()
    await page.getByRole('switch', { name: 'Use the GPU (WebGL2) for the preview' }).click()
    await page.keyboard.press('Escape')
    await expect.poll(() => page.locator('canvas[data-renderer]').getAttribute('data-renderer')).toBe('canvas2d')
    await expect.poll(async () => colourCount((await screenPixels(page)).data), { timeout: 20_000 }).toBeGreaterThan(40)
    const s = await playFor(2000)
    report.push(`Canvas 2D fallback, 3 layers: paint ${s.fps.toFixed(1)} fps, render CPU p95 ${s.renderMs.p95.toFixed(1)} ms`)
    await page.getByRole('button', { name: 'Preferences' }).click()
    await page.getByRole('tab', { name: 'Performance' }).click()
    await page.getByRole('switch', { name: 'Use the GPU (WebGL2) for the preview' }).click()
    await page.keyboard.press('Escape')
    await expect.poll(() => page.locator('canvas[data-renderer]').getAttribute('data-renderer')).toBe('webgl2')
  })
})
