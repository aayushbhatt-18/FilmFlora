import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { run } from '../../src/main/media/process'
import { launchApp, screenshot, until } from '../helpers/app'
import { bins, makeTempDir, makeVideo, removeDir } from '../helpers/fixtures'

/**
 * Phase 8 end-to-end in the built app: sound library, mixer and meters, beats,
 * pauses, processed audio, and recording with Chromium's fake microphone and
 * camera (real devices are not touched).
 */

let app: ElectronApplication
let page: Page
let dir: string
const errors: string[] = []

const seq = () => page.evaluate(() => window.__filmfloraPreview!.store.getState().sequence)
const clips = async () => (await seq()).clips
const place = (path: string, time: number) => page.evaluate(([p, t]) => window.__filmfloraPreview!.store.getState().importMedia([p as string], { place: { time: t as number }, quiet: true }).then((a) => a[0].id), [path, time] as const)
const ready = (id: string) => until(() => page.evaluate((i) => !!window.__filmfloraPreview!.store.getState().media.find((m) => m.id === i)?.audio, id))
const fresh = () =>
  page.evaluate(() => {
    const s = window.__filmfloraPreview!.store.getState()
    s.pause()
    s.closeDialog()
    s.newProject('16:9')
  })
const meter = (id: string) => page.locator(`[data-meter="${id}"]`).getAttribute('data-level').then(Number)
const play = (t: number) =>
  page.evaluate((at) => {
    const s = window.__filmfloraPreview!.store.getState()
    s.pause()
    s.seek(at)
    s.play()
  }, t)
const select = (id: string) => page.evaluate((i) => window.__filmfloraPreview!.store.getState().selectClips([i]), id)
/** Loudest meter reading over a short while. */
const loudest = async (id: string, ms = 900) => {
  let m = 0
  const end = Date.now() + ms
  while (Date.now() < end) m = Math.max(m, await meter(id))
  return m
}

beforeAll(async () => {
  dir = await makeTempDir('filmflora-audio-')
  ;({ app, page } = await launchApp(join(dir, 'user'), ['--use-fake-device-for-media-stream']))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await page.evaluate(() => window.__filmfloraPreview!.store.getState().newProject('16:9'))
})
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('sound library and beats', () => {
  it('makes a song, places it and finds its beat', async () => {
    await page.getByRole('tab', { name: 'Audio', exact: true }).first().click()
    await page.getByRole('button', { name: 'Add Bright Horizons' }).click({ force: true })
    await until(async () => (await clips()).length === 1, 60_000)
    const c = (await clips())[0]
    expect(c).toMatchObject({ kind: 'audio', start: 0 })
    expect(c.duration).toBeCloseTo(120, 0)
    await ready(c.mediaId!)
    await page.getByRole('button', { name: 'Auto Beat Sync' }).click()
    const summary = page.getByTestId('beat-summary')
    await until(async () => /BPM/.test((await summary.textContent()) ?? ''), 30_000)
    const [, bpm, n] = /(\d+) BPM · (\d+) beats/.exec((await summary.textContent())!)!.map(Number)
    // Upbeat songs are written at 116–129 BPM and last 120 s.
    expect(bpm).toBeGreaterThanOrEqual(115)
    expect(bpm).toBeLessThanOrEqual(130)
    expect(Math.abs(n - bpm * 2)).toBeLessThan(bpm * 0.12)
    await screenshot(page, 'p8-beats')
    await page.getByRole('button', { name: 'Add Beat Markers' }).click()
    const m = (await seq()).markers.filter((x) => x.beat)
    expect(m.length).toBe(n)
    await page.keyboard.press('Control+z')
    expect((await seq()).markers.length).toBe(0)
  })

  it('moves cuts onto beats and keeps linked sound with its picture', async () => {
    const v = await makeVideo(join(dir, 'shots.mp4'), { seconds: 8 })
    for (const t of [0, 1.3, 3.1]) {
      await page.evaluate(() => window.__filmfloraPreview!.store.getState().clearSelection())
      const id = await place(v, t)
      await ready(id)
      // Trim each shot so the next one fits right after it.
      await page.evaluate((at) => {
        const s = window.__filmfloraPreview!.store.getState()
        const c = s.sequence.clips.find((x) => x.kind === 'video' && Math.abs(x.start - at) < 0.02)!
        const len = { 0: 1.3, 1.3: 1.8, 3.1: 2.2 }[at]!
        s.edit((q) => ({ clips: q.clips.map((x) => (x.id === c.id || x.id === c.linkedId ? { ...x, duration: len } : x)) }))
      }, t)
    }
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().clearSelection())
    await page.getByRole('button', { name: 'Auto Beat Sync' }).click()
    await until(async () => /BPM/.test((await page.getByTestId('beat-summary').textContent()) ?? ''))
    await page.getByRole('button', { name: 'Sync Cuts to Beat' }).click()
    const all = await clips()
    const shots = all.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start)
    expect(shots.length).toBe(3)
    for (let i = 0; i < 3; i++) {
      if (i) expect(shots[i].start).toBeCloseTo(shots[i - 1].start + shots[i - 1].duration, 3)
      const partner = all.find((c) => c.id === shots[i].linkedId)!
      expect(partner.start).toBeCloseTo(shots[i].start, 5)
      expect(partner.duration).toBeCloseTo(shots[i].duration, 5)
    }
    // Cuts are whole beats apart (beat ≈ 0.465–0.517 s, plus frame rounding).
    const gap = shots[1].duration
    const beats = Math.round(gap / 0.49)
    expect(Math.abs(gap / beats - 0.49)).toBeLessThan(0.045)
  })
})

describe('mixer', () => {
  it('shows levels, and level, mute, solo and master change the sound', async () => {
    await fresh()
    const tone = join(dir, 'tone.wav')
    const other = join(dir, 'other.wav')
    await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=20:sample_rate=48000', '-af', 'volume=12dB', tone])
    await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=550:duration=20:sample_rate=48000', '-af', 'volume=12dB', other])
    const [a, b] = [await place(tone, 0), await place(other, 0)]
    await ready(a)
    await ready(b)
    const cs = await clips()
    const [ta, tb] = [cs.find((c) => c.mediaId === a)!.trackId, cs.find((c) => c.mediaId === b)!.trackId]
    expect(ta).not.toBe(tb)
    await page.getByRole('button', { name: 'Audio mixer' }).click()
    await play(0)
    await until(async () => (await meter(ta)) > 0.7 && (await meter(tb)) > 0.7)
    await screenshot(page, 'p8-mixer')
    const strip = async (id: string) => page.locator(`[data-strip]`).filter({ has: page.locator(`[data-meter="${id}"]`) })
    const value = (await strip(ta)).locator('input[type=number]')
    await value.fill('-30')
    await value.press('Enter')
    await until(async () => (await meter(ta)) < 0.5)
    expect(await meter(tb)).toBeGreaterThan(0.7)
    await (await strip(ta)).getByRole('button', { name: /Solo/ }).click()
    await until(async () => (await meter(tb)) === 0)
    expect((await seq()).tracks.find((t) => t.id === ta)).toMatchObject({ volume: -30, solo: true })
    await (await strip(ta)).getByRole('button', { name: /solo/i }).click()
    const before = await loudest('master')
    const master = (await strip('master')).locator('input[type=number]')
    await master.fill('-40')
    await master.press('Enter')
    await until(async () => (await meter('master')) < before - 0.4)
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().pause())
    for (let i = 0; i < 4; i++) await page.evaluate(() => window.__filmfloraPreview!.store.getState().undo())
    expect((await seq()).masterVolume).toBeUndefined()
  })

  it('ducks the music while the voice speaks', async () => {
    await fresh()
    const voice = join(dir, 'voice.wav')
    // "Speech" from 2 s to 4 s only.
    await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*300*t)*between(t,2,4)':d=8:s=48000", voice])
    const [v, m] = [await place(voice, 0), await place(join(dir, 'tone.wav'), 0)]
    await ready(v)
    await ready(m)
    const cs = await clips()
    const vc = cs.find((c) => c.mediaId === v)!
    const mt = cs.find((c) => c.mediaId === m)!.trackId
    await page.evaluate((id) => window.__filmfloraPreview!.store.getState().setClipProps(id, { ducking: true, duckAmount: 90 }), vc.id)
    // The waveform tells where the voice speaks; it loads on first use.
    await play(0)
    await page.waitForTimeout(400)
    await play(0.2)
    await page.waitForTimeout(500)
    const open = await loudest(mt, 400)
    await play(2.6)
    await page.waitForTimeout(700)
    const ducked = await loudest(mt, 300)
    await play(5.5)
    await page.waitForTimeout(500)
    const back = await loudest(mt, 400)
    // 90% quieter = −20 dB = a third of the 60 dB meter.
    expect(open - ducked).toBeGreaterThan(0.25)
    expect(Math.abs(back - open)).toBeLessThan(0.08)
  })
})

describe('processing and pauses', () => {
  it('denoises and shifts pitch in the background, then plays the result', async () => {
    const c = (await clips()).find((x) => x.kind === 'audio')!
    await select(c.id)
    await page.evaluate((id) => window.__filmfloraPreview!.store.getState().setClipProps(id, { denoise: true, pitch: 3, voiceChanger: 'Robot', eqPreset: 'Podcast' }), c.id)
    await page.getByRole('tab', { name: 'Audio', exact: true }).last().click()
    await play(2)
    await page.getByText('Processing the sound').waitFor()
    await page.getByText('Processing the sound').waitFor({ state: 'hidden', timeout: 30_000 })
    await play(2)
    expect(await loudest(c.trackId, 1200)).toBeGreaterThan(0.2)
    await screenshot(page, 'p8-audio-tab')
  })

  it('removes pauses from a linked clip', async () => {
    await fresh()
    const talk = join(dir, 'talk.mp4')
    await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30:duration=10', '-f', 'lavfi', '-i', "aevalsrc='(0.4*sin(2*PI*250*t))*(between(t,1,3)+between(t,5,6)+between(t,8,10))+0.002*random(0)':d=10:s=48000", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', talk])
    await ready(await place(talk, 0))
    await page.getByRole('button', { name: 'Tools', exact: true }).click().catch(() => page.getByText('Tools', { exact: true }).first().click())
    await page.getByRole('menuitem', { name: 'Silence Detection…' }).click()
    await page.getByText(/3 pauses/).waitFor()
    await screenshot(page, 'p8-silence')
    await page.getByRole('button', { name: 'Remove Pauses' }).click()
    const all = await clips()
    const v = all.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start)
    expect(v.length).toBe(3)
    expect(v[0].start).toBeCloseTo(0, 3)
    // 5 s of sound plus 0.1 s on each inner side.
    const total = v.reduce((s, c) => s + c.duration, 0)
    expect(total).toBeGreaterThan(5.2)
    expect(total).toBeLessThan(5.9)
    for (const [i, c] of v.entries()) {
      const p = all.find((x) => x.id === c.linkedId)!
      expect(p).toMatchObject({ start: c.start, duration: c.duration, sourceIn: c.sourceIn })
      if (i) expect(c.start).toBeCloseTo(v[i - 1].start + v[i - 1].duration, 3)
    }
    await page.keyboard.press('Control+z')
    expect((await clips()).length).toBe(2)
  })
})

describe('recording', () => {
  it('records a voiceover at the playhead while the timeline plays', async () => {
    await page.evaluate(() => {
      const s = window.__filmfloraPreview!.store.getState()
      s.clearSelection()
      s.seek(2)
    })
    await page.getByRole('button', { name: 'Record voiceover' }).click()
    const panel = page.getByRole('dialog', { name: 'Record Voiceover' })
    await panel.getByRole('button', { name: 'Record', exact: true }).click()
    await panel.getByTestId('record-time').waitFor({ timeout: 10_000 })
    await page.waitForTimeout(2600)
    await screenshot(page, 'p8-voiceover')
    await panel.getByRole('button', { name: 'Stop' }).click()
    await panel.waitFor({ state: 'hidden', timeout: 20_000 })
    const s = await seq()
    const track = s.tracks.find((t) => t.name === 'Voiceover')!
    const c = s.clips.find((x) => x.trackId === track.id)!
    expect(c.start).toBeCloseTo(2, 2)
    expect(c.duration).toBeGreaterThan(1.8)
    // What was recorded before the timeline moved is trimmed off.
    expect(c.sourceIn).toBeGreaterThan(0)
    expect(c.sourceIn).toBeLessThan(1.5)
    await ready(c.mediaId!)
  })

  it.each([
    ['Record Webcam', 'webcam'],
    ['Record Screen', 'screen']
  ])('%s makes a video clip', async (item, name) => {
    await page.getByRole('tab', { name: 'Media', exact: true }).first().click()
    // The camera is Chromium's fake one; macOS would still ask whoever sits at the computer.
    await app.evaluate(({ systemPreferences }) => void (systemPreferences.askForMediaAccess = async () => true))
    const before = (await clips()).filter((c) => c.kind === 'video').length
    await page.getByRole('button', { name: 'Import', exact: true }).first().click()
    await page.getByRole('menuitem', { name: item }).click()
    const panel = page.getByRole('dialog', { name: item })
    const rec = panel.getByRole('button', { name: 'Record', exact: true })
    await until(async () => await rec.isEnabled(), 15_000).catch(async () => {
      throw new Error(`Record stays disabled; the panel says: ${await panel.innerText()}`)
    })
    if (name !== 'screen') await screenshot(page, `p8-${name}`) // the screen picker shows whatever is open on this computer
    await rec.click()
    await panel.getByTestId('record-time').waitFor({ timeout: 10_000 })
    await page.waitForTimeout(2500)
    await panel.getByRole('button', { name: 'Stop' }).click()
    await panel.waitFor({ state: 'hidden', timeout: 60_000 })
    const v = (await clips()).filter((c) => c.kind === 'video')
    expect(v.length).toBe(before + 1)
    const media = await page.evaluate(() => window.__filmfloraPreview!.store.getState().media.at(-1)!)
    expect(media.duration).toBeGreaterThan(1.5)
    expect(media).toMatchObject({ type: 'video', fps: 30, videoCodec: 'h264' })
  })

  it('logs no errors', () => expect(errors).toEqual([]))
})
