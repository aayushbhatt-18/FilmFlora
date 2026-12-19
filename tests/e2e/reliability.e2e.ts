import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { graphics, launchApp, NO_CARD, stubOpenDialog, until } from '../helpers/app'
import { makeAudio, makeColorVideo, makeTempDir, makeVideo, removeDir } from '../helpers/fixtures'

/** Long and mixed use: hundreds of random edits with undo, playing over cuts, transitions and effects, and editing sound. */

let app: ElectronApplication
let page: Page
let dir: string
const errors: string[] = []
const settle = (ms = 200) => new Promise((r) => setTimeout(r, ms))
const state = <T>(fn: string): Promise<T> => page.evaluate((f) => (new Function('s', `return ${f}`) as (s: unknown) => unknown)(window.__filmfloraPreview!.store.getState()), fn) as Promise<T>

beforeAll(async () => {
  dir = await makeTempDir('reliability-')
  const files = [await makeColorVideo(join(dir, 'red.mp4'), '0xC03030', 4), await makeColorVideo(join(dir, 'green.mp4'), '0x30A040', 4), await makeVideo(join(dir, 'pattern.mp4'), { seconds: 6, width: 1280, height: 720 }), await makeAudio(join(dir, 'song.wav'), 8)]
  ;({ app, page } = await launchApp(join(dir, 'user')))
  page.setDefaultTimeout(8000)
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await page.getByRole('button', { name: 'New Project', exact: true }).click()
  await stubOpenDialog(app, files)
  await page.keyboard.press('Control+i')
  await until(() => state<boolean>('s.media.length===4 && s.media.every(m=>m.type==="image"||m.waveform||!m.hasAudio&&m.type!=="audio")'))
})
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('random editing', () => {
  it('400 mixed edits never overlap clips, part linked sound or lose a step of undo', async () => {
    const problems = await page.evaluate(() => {
      const store = window.__filmfloraPreview!.store
      const s = () => store.getState()
      let seed = 12345
      const rnd = (n: number) => (seed = (seed * 16807) % 2147483647) % n
      const pick = <T,>(a: T[]): T => a[rnd(a.length)]
      const out: string[] = []
      const check = (what: string) => {
        const { clips, tracks, fps } = s().sequence
        const end = (c: (typeof clips)[number]) => c.start + c.duration
        for (const t of tracks) {
          const on = clips.filter((c) => c.trackId === t.id).sort((a, b) => a.start - b.start)
          on.forEach((c, i) => i > 0 && c.start < end(on[i - 1]) - 1e-5 && out.push(`${what}: overlap on ${t.name} at ${c.start}`))
        }
        for (const c of clips) {
          if (!tracks.some((t) => t.id === c.trackId)) out.push(`${what}: clip without a track`)
          if (c.start < -1e-6 || c.duration < 1 / fps - 1e-4 || !Number.isFinite(c.start + c.duration)) out.push(`${what}: bad times ${c.start} ${c.duration}`)
          if (c.transitionIn && c.transitionIn.duration > c.duration / 2 + 1e-6) out.push(`${what}: transition longer than half its clip`)
          const p = c.linkedId ? clips.find((x) => x.id === c.linkedId) : undefined
          if (c.linkedId && p?.linkedId !== c.id) out.push(`${what}: broken link`)
          if (p && (Math.abs(p.start - c.start) > 1e-5 || Math.abs(p.duration - c.duration) > 1e-5 || Math.abs(p.sourceIn - c.sourceIn) > 1e-5)) out.push(`${what}: sound out of step by ${p.start - c.start}`)
        }
      }
      const fx = (kind: 'effect' | 'transition', presetId: string) => ({ id: presetId, presetId, name: presetId, kind, tab: 'effects', category: '', hue: 0, hue2: 0 }) as Parameters<ReturnType<typeof s>['applyEffectToClip']>[1]
      const visual = () => s().sequence.clips.filter((c) => c.kind !== 'audio')
      const actions: Record<string, () => void> = {
        add: () => s().placeMediaAsset(pick(s().media), { time: rnd(200) / 10 }),
        seekSplit: () => (s().clearSelection(), s().seek(rnd(300) / 10), s().splitAtPlayhead()),
        remove: () => (s().selectClip(pick(s().sequence.clips)?.id), s().deleteSelected(rnd(2) === 0)),
        paste: () => (s().selectClips(s().sequence.clips.slice(rnd(3), 3 + rnd(3)).map((c) => c.id)), s().copySelection(), s().seek(rnd(300) / 10), s().paste()),
        speed: () => (visual().length ? s().setClipSpeed(pick(visual()).id, [0.5, 2, 1.37, 1][rnd(4)]) : undefined),
        effect: () => (visual().length ? s().applyEffectToClip(pick(visual()).id, fx('effect', pick(['gaussian-haze', 'vhs-tape']))) : undefined),
        transition: () => (visual().length ? s().setTransition(pick(visual()).id, fx('transition', pick(['cross-dissolve', 'push-left']))) : undefined),
        longer: () => (visual().length ? s().setTransitionDuration(pick(visual()).id, rnd(40) / 10) : undefined),
        untransition: () => (visual().length ? s().removeTransition(pick(visual()).id) : undefined),
        gaps: () => s().closeGaps(),
        reverse: () => (s().selectClip(pick(s().sequence.clips)?.id), s().toggleReverse(), s().toggleReverse())
      }
      const picture = () => JSON.stringify(s().sequence.clips) + JSON.stringify(s().sequence.tracks)
      const states = [picture()]
      for (let i = 0; i < 400; i++) {
        const name = pick(Object.keys(actions))
        const before = s().past.length
        actions[name]()
        if (s().sequence.clips.length > 60) {
          s().selectClips(s().sequence.clips.slice(0, 30).map((c) => c.id))
          s().deleteSelected(false)
        }
        if (s().past.length !== before) check(`${i} ${name}`)
        if (out.length > 5) return out
      }
      // Undo walks back through the very same states, redo forward again.
      const last = picture()
      const seen: string[] = [last]
      while (s().past.length) {
        s().undo()
        seen.push(picture())
      }
      if (s().past.length === 0 && s().future.length < 290 && seen[seen.length - 1] !== states[0]) out.push('undo did not reach the start')
      for (let i = seen.length - 2; i >= 0; i--) {
        s().redo()
        if (picture() !== seen[i]) return [...out, `redo ${i} differs`]
      }
      if (picture() !== last) out.push('redo did not return to the end')
      return out
    })
    expect(problems).toEqual([])
  })
})

describe('playback', () => {
  beforeAll(async () => {
    await page.evaluate(() => {
      const s = () => window.__filmfloraPreview!.store.getState()
      const media = s().media
      s().selectAll()
      s().deleteSelected(false)
      const by = (n: string) => media.find((m) => m.name.startsWith(n))!
      const track = s().sequence.tracks.filter((t) => t.kind === 'video').pop()!.id
      s().placeMediaAsset(by('red'), { time: 0, trackId: track })
      s().placeMediaAsset(by('green'), { time: 4, trackId: track })
      s().placeMediaAsset(by('pattern'), { time: 8, trackId: track })
      const clips = s().sequence.clips.filter((c) => c.kind === 'video').sort((a, b) => a.start - b.start)
      s().edit((q) => ({
        clips: q.clips.map((c) =>
          c.id === clips[0].id ? { ...c, effects: [{ presetId: 'gaussian-haze', name: 'a', category: 'effect' as const }, { presetId: 'vhs-tape', name: 'b', category: 'effect' as const }] }
          : c.id === clips[1].id ? { ...c, transitionIn: { presetId: 'cross-dissolve', name: 'x', duration: 1 }, effects: [{ presetId: 'gaussian-haze', name: 'a', category: 'effect' as const }] }
          : c.id === clips[2].id ? { ...c, transitionIn: { presetId: 'push-left', name: 'y', duration: 1 } } : c
        )
      }))
      s().seek(0)
    })
    await settle(800)
  })

  it('over cuts, transitions and effects shows no black frame and keeps moving evenly', async ({ skip }) => {
    skip((await graphics(page)) === 'none', NO_CARD)
    const r = await page.evaluate(async () => {
      const p = window.__filmfloraPreview!
      const s = () => p.store.getState()
      s().play()
      const from = performance.now()
      const rows: { wall: number; head: number; light: number }[] = []
      p.reset()
      while (s().playing && performance.now() - from < 13_000) {
        await new Promise((x) => requestAnimationFrame(x))
        if (rows.length && performance.now() - from - rows[rows.length - 1].wall < 100) continue
        const px = p.sample(16, 9)!
        let light = 0
        for (let i = 0; i < px.length; i += 4) light = Math.max(light, px[i] + px[i + 1] + px[i + 2])
        rows.push({ wall: performance.now() - from, head: s().playhead, light })
      }
      return { rows, end: s().playhead, stats: p.read() }
    })
    expect(r.rows.filter((x) => x.head < 13.8 && x.light < 120)).toEqual([])
    for (let i = 1; i < r.rows.length; i++) expect(r.rows[i].head).toBeGreaterThanOrEqual(r.rows[i - 1].head)
    const a = r.rows[10]
    const b = r.rows[r.rows.length - 1]
    expect(Math.abs(b.head - a.head - (b.wall - a.wall) / 1000)).toBeLessThan(0.15)
    console.log(`playback: ${r.stats.fps.toFixed(1)} fps, frame interval p95 ${r.stats.frameIntervalMs.p95.toFixed(1)} ms`)
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().pause())
  })

  it('starts and stops twenty times in a row', async ({ skip }) => {
    skip((await graphics(page)) === 'none', NO_CARD)
    for (let i = 0; i < 20; i++) {
      // On a slow computer twenty rounds last longer than the timeline, and playback would stop by itself.
      if (i % 2 === 0) await page.evaluate(() => window.__filmfloraPreview!.store.getState().seek(0))
      await page.keyboard.press('Space')
      await settle(30)
      expect(await state('s.playing')).toBe(i % 2 === 0)
    }
  })

  it('clicking the ruler shows that frame', async () => {
    const lane = (await page.locator('[data-lane]').first().boundingBox())!
    const px = await state<number>('s.pxPerSec')
    const ruler = (await page.locator('[data-timeline-fixed]').first().boundingBox())!
    await page.mouse.click(lane.x + 2 * px, ruler.y + 18)
    await settle(500)
    expect(Math.abs((await state<number>('s.playhead')) - 2)).toBeLessThan(0.05)
    const red = await page.evaluate(() => window.__filmfloraPreview!.sample(16, 9)!.slice((4 * 16 + 8) * 4, (4 * 16 + 8) * 4 + 3))
    expect(red[0]).toBeGreaterThan(red[1] + 60)
  })
})

it('messages let the mouse through to the timeline, and can be dismissed', async () => {
  await page.evaluate(() => window.__filmfloraPreview!.store.getState().pushToast('A message over the timeline', 'info'))
  const text = page.getByText('A message over the timeline')
  await text.waitFor()
  const b = (await text.boundingBox())!
  const under = await page.evaluate(([x, y]) => !document.elementFromPoint(x, y)?.closest('.ff-toast'), [b.x + b.width / 2, b.y + b.height / 2])
  expect(under).toBe(true)
  await page.locator('.ff-toast', { has: text }).getByRole('button', { name: 'Dismiss' }).click()
  await until(async () => (await text.count()) === 0)
})

describe('sound', () => {
  it('drops, moves, trims, splits, fades and deletes like any clip, and undoes each', async () => {
    const song = page.locator('[data-kind="audio"][aria-label^="song.wav"]')
    const num = async (a: string, n = 0) => Number(await song.nth(n).getAttribute(a))
    await page.getByRole('tab', { name: 'Media', exact: true }).first().click()
    const card = (await page.locator('[title^="song.wav"]').first().boundingBox())!
    await page.locator('[data-timeline-scroll]').evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await settle()
    const lane = (await page.locator('[data-lane]').last().boundingBox())!
    const ruler = (await page.locator('[data-timeline-fixed]').first().boundingBox())!
    const move = async (x0: number, y0: number, x1: number, y1: number) => {
      await page.mouse.move(x0, y0)
      await page.mouse.down()
      await page.mouse.move(x1, y1, { steps: 10 })
      await page.mouse.move(x1 + 1, y1)
      await page.mouse.move(x1, y1)
      await page.mouse.up()
      await settle()
    }
    await move(card.x + card.width / 2, card.y + card.height / 2, lane.x + 4, lane.y + lane.height / 2)
    expect(await num('data-start')).toBe(0)
    await until(async () => (await song.locator('svg path').count()) > 0) // its waveform
    const px = await state<number>('s.pxPerSec')
    let b = (await song.boundingBox())!
    await page.keyboard.press('n') // no snapping: exact distances
    await move(b.x + b.width / 2, b.y + b.height / 2, b.x + b.width / 2 + px, b.y + b.height / 2)
    expect(await num('data-start')).toBeCloseTo(1, 1)
    b = (await song.boundingBox())!
    await move(b.x + b.width - 2, b.y + b.height / 2, b.x + b.width - 2 - 2 * px, b.y + b.height / 2)
    expect(await num('data-duration')).toBeCloseTo(6, 1)
    await page.mouse.click(lane.x + 3 * px, ruler.y + 18)
    await song.click()
    await page.keyboard.press('Control+b')
    expect(await song.count()).toBe(2)
    await song.first().click()
    for (const [label, v] of [['Fade In value', '0.5'], ['Fade Out value', '0.7'], ['Volume value', '-6']]) {
      await page.getByRole('spinbutton', { name: label }).fill(v)
      await page.keyboard.press('Enter')
    }
    const id = await song.first().getAttribute('data-clip-id')
    expect(await page.evaluate((i) => window.__filmfloraPreview!.store.getState().sequence.clips.find((c) => c.id === i)!.props, id)).toMatchObject({ fadeIn: 0.5, fadeOut: 0.7, volume: -6 })
    await page.evaluate(() => (document.activeElement as HTMLElement).blur())
    await song.first().click({ position: { x: 20, y: 6 } })
    await page.keyboard.press('Delete')
    expect(await song.count()).toBe(1)
    // One step each for: delete, three settings, split, trim, move, placing.
    for (let i = 0; i < 8; i++) await page.keyboard.press('Control+z')
    expect(await song.count()).toBe(0)
    expect(await page.locator('[data-kind="video"]').count()).toBe(3)
  })
  it('nothing was logged as an error', () => expect(errors).toEqual([]))
})
