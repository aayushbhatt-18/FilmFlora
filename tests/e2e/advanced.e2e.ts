import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { run } from '../../src/main/media/process'
import { launchApp, screenshot, until } from '../helpers/app'
import { bins, decodeFrame, frameDiff, makeColorVideo, makeMovingObject, makeShakyVideo, makeTempDir, makeVideo, removeDir } from '../helpers/fixtures'

/** Phase 9 end to end: keying, masks, ramps, stabilization, tracking, split screen, compounds and history in the built app. */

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
const drag = async (a: [number, number], b: [number, number]) => {
  await page.mouse.move(...a)
  await page.mouse.down()
  await page.mouse.move((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, { steps: 4 })
  await page.mouse.move(...b, { steps: 4 })
  await page.mouse.up()
}

beforeAll(async () => {
  dir = await makeTempDir('filmflora-adv-')
  ;({ app, page } = await launchApp(join(dir, 'user')))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  page.on('pageerror', (e) => errors.push(e.message))
  await fresh()
})
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('chroma key and masks', () => {
  let top = ''
  it('keys out the colour picked in the player and shows the layer below', async () => {
    const red = await makeColorVideo(join(dir, 'red.mp4'), '0xC03030')
    const screen = join(dir, 'green.mp4')
    await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=0x20B040:size=1280x720:rate=30:duration=3', '-vf', 'drawbox=x=480:y=200:w=320:h=320:color=0xD0A080:t=fill,noise=alls=6:allf=t', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', screen])
    await filmstrip(await place(red, 0))
    await filmstrip(await place(screen, 0))
    top = (await clips()).find((c) => c.name === 'green.mp4')!.id
    await select([top])
    await seek(1)
    expect(at(await sample(), 0.1, 0.8)[1]).toBeGreaterThan(130)
    await tab('Video')
    await page.getByRole('switch', { name: 'Enable Chroma Key' }).click()
    await open('Chroma Key')
    await page.getByRole('button', { name: 'Pick' }).click()
    await page.mouse.move(...(await inPlayer(0.1, 0.8)))
    await settle(150)
    await page.mouse.click(...(await inPlayer(0.12, 0.8)))
    const key = String((await clips()).find((c) => c.id === top)!.props.keyColor)
    expect(parseInt(key.slice(3, 5), 16)).toBeGreaterThan(150)
    await settle()
    const px = await sample()
    const bg = at(px, 0.1, 0.8)
    expect(bg[0]).toBeGreaterThan(150)
    expect(bg[1]).toBeLessThan(80)
    const skin = at(px, 0.5, 0.5)
    expect(Math.abs(skin[0] - 0xd0)).toBeLessThan(25)
    expect(Math.abs(skin[1] - 0xa0)).toBeLessThan(25)
    await page.getByRole('switch', { name: 'Show Alpha' }).click()
    await settle()
    await screenshot(page, 'p9-key-alpha')
    await page.getByRole('switch', { name: 'Show Alpha' }).click()
    await page.getByRole('switch', { name: 'Enable Chroma Key' }).click()
  })

  it('a rectangle mask limits the layer and moves with the mouse', async () => {
    await open('Mask')
    await page.getByRole('button', { name: 'Rectangle' }).click()
    await settle()
    let px = await sample()
    expect(at(px, 0.1, 0.8)[0]).toBeGreaterThan(150) // red below
    expect(at(px, 0.3, 0.5)[1]).toBeGreaterThan(130) // green inside
    await drag(await inPlayer(0.5, 0.5), await inPlayer(0.3, 0.5))
    await settle()
    const c = (await clips()).find((x) => x.id === top)!
    expect(Number(c.props.maskX)).toBeCloseTo(-20, -0.5)
    px = await sample()
    expect(at(px, 0.05, 0.5)[1]).toBeGreaterThan(130)
    expect(at(px, 0.7, 0.5)[0]).toBeGreaterThan(150)
    await screenshot(page, 'p9-mask')
  })

  it('draws a pen mask', async () => {
    await page.getByRole('button', { name: 'Pen / Bezier' }).click()
    for (const [x, y] of [[0.2, 0.2], [0.8, 0.2], [0.5, 0.9]]) await page.mouse.click(...(await inPlayer(x, y)))
    await page.mouse.click(...(await inPlayer(0.2, 0.2)))
    await settle()
    const px = await sample()
    expect(at(px, 0.3, 0.26)[1]).toBeGreaterThan(130) // in the triangle
    expect(at(px, 0.2, 0.8)[0]).toBeGreaterThan(150) // outside
    await screenshot(page, 'p9-pen')
    await page.getByRole('toolbar', { name: 'Mask' }).getByRole('button', { name: 'Done' }).click()
    await page.getByRole('button', { name: 'None' }).first().click()
  })
})

describe('speed', () => {
  it('a ramp preset retimes picture and sound together and shows the exact frames', async () => {
    await fresh()
    const file = await makeVideo(join(dir, 'ramp.mp4'), { width: 1280, height: 720, seconds: 6 })
    await filmstrip(await place(file, 0))
    const v = (await clips()).find((c) => c.kind === 'video')!
    await select([v.id])
    await tab('Speed')
    await page.getByRole('button', { name: 'Hero Moment' }).click()
    const [pic, snd] = ['video', 'audio'].map((k) => k) && (await Promise.all(['video', 'audio'].map(async (k) => (await clips()).find((c) => c.kind === k)!)))
    expect(pic.ramp!.length).toBe(6)
    expect(pic.duration).toBeGreaterThan(3)
    expect(pic.duration * pic.speed).toBeCloseTo(6, 4)
    expect(snd.duration).toBeCloseTo(pic.duration, 6)
    // The frame in the middle of the slow part is the one the curve says.
    const t = Math.round(pic.duration * 0.5 * 30) / 30
    await seek(t)
    const n = await page.evaluate((x) => {
      const c = window.__filmfloraPreview!.store.getState().sequence.clips.find((k) => k.kind === 'video')!
      // Integrate the curve independently of the app's own clock.
      const r = c.ramp!
      const speed = (s: number) => {
        if (s <= r[0].s) return r[0].v
        for (let i = 1; i < r.length; i++)
          if (s <= r[i].s) {
            const p = (s - r[i - 1].s) / (r[i].s - r[i - 1].s)
            return r[i - 1].v + (r[i].v - r[i - 1].v) * p * p * (3 - 2 * p)
          }
        return r[r.length - 1].v
      }
      let s = 0
      for (let k = 0; k < 20000; k++) s += (speed(s) * x) / 20000
      return Math.floor(s * 30 + 1e-3)
    }, t)
    const px = await sample(320, 180)
    const diffs = await Promise.all([n - 2, n - 1, n, n + 1, n + 2].map(async (k) => frameDiff(px, await decodeFrame(file, k, 320, 180))))
    expect(Math.abs(diffs.indexOf(Math.min(...diffs)) - 2)).toBeLessThanOrEqual(1)
    await screenshot(page, 'p9-ramp')
    // Dragging a curve point changes the length.
    const before = pic.duration
    const point = page.locator('circle[data-point="2"]')
    await point.scrollIntoViewIfNeeded()
    const b = (await point.boundingBox())!
    await drag([b.x + 5, b.y + 5], [b.x + 5, b.y - 30])
    expect((await clips()).find((c) => c.kind === 'video')!.duration).toBeLessThan(before)
    await page.getByRole('button', { name: 'Reset Speed Ramping' }).click()
    expect((await clips()).find((c) => c.kind === 'video')!.ramp).toBeUndefined()
  })

  it('slow motion creates in-between pictures', async () => {
    const v = (await clips()).find((c) => c.kind === 'video')!
    await page.evaluate((id) => window.__filmfloraPreview!.store.getState().setClipSpeed(id, 0.25), v.id)
    await seek(2 + 2 / 30) // halfway between two source frames
    const off = await sample(320, 180)
    for (const mode of ['Frame Blending', 'Optical Flow']) {
      await page.evaluate(([id, m]) => window.__filmfloraPreview!.store.getState().setClipProp(id, 'slowMotion', m), [v.id, mode])
      await settle(900)
      const d = frameDiff(off, await sample(320, 180))
      expect(d, mode).toBeGreaterThan(0.05)
      expect(d, mode).toBeLessThan(25)
    }
  })
})

describe('stabilization and tracking', () => {
  it('steadies shaky footage', async () => {
    await fresh()
    await filmstrip(await place(await makeShakyVideo(join(dir, 'shaky.mp4'), '24*sin(t*17)', '18*sin(t*23)'), 0))
    const id = (await clips())[0].id
    await select([id])
    const pair = async () => {
      // Frames where the shake is at opposite ends (17·t = π/2 and 3π/2).
      await seek(51 / 30)
      const a = await sample(320, 180)
      await seek(56 / 30)
      return frameDiff(a, await sample(320, 180))
    }
    const shaky = await pair()
    await tab('Video')
    await page.getByRole('switch', { name: 'Enable Stabilization' }).click()
    await open('Stabilization')
    await until(async () => (await page.getByText('Higher levels are steadier').count()) === 1, 30_000)
    await settle()
    const steady = await pair()
    expect(steady).toBeLessThan(shaky * 0.45)
    await screenshot(page, 'p9-stabilized')
  })

  it('tracks an object, hides it and attaches a title', async () => {
    await fresh()
    await filmstrip(await place(await makeMovingObject(join(dir, 'object.mp4'), '200+t*220', '280+120*sin(t*2)'), 0))
    const v = (await clips())[0]
    await select([v.id])
    await seek(1.5)
    await tab('Video')
    await open('Motion Tracking')
    await page.getByRole('button', { name: 'Track an Object…' }).click()
    const c = [200 + 1.5 * 220 + 80, 280 + 120 * Math.sin(3) + 80]
    await drag(await inPlayer((c[0] - 90) / 1280, (c[1] - 90) / 720), await inPlayer((c[0] + 90) / 1280, (c[1] + 90) / 720))
    await screenshot(page, 'p9-track-box')
    await page.getByRole('button', { name: 'Track', exact: true }).click()
    await until(async () => !!(await clips()).find((x) => x.id === v.id)?.track, 30_000)
    await seek(0.5)
    await screenshot(page, 'p9-tracked')
    const box = (await page.getByTestId('tracked-object').locator('rect').boundingBox())!
    const p = await inPlayer((200 + 110 + 80) / 1280, (280 + 120 * Math.sin(1) + 80) / 720)
    expect(Math.hypot(box.x + box.width / 2 - p[0], box.y + box.height / 2 - p[1])).toBeLessThan(6)

    // A title that follows it.
    await page.evaluate((d) => {
      const s = window.__filmfloraPreview!.store.getState()
      s.placeLibraryItem({ id: 'x', kind: 'title', name: 'Label', category: '', hue: 0, presetId: undefined, duration: d } as never, { time: 0 })
    }, 3)
    await select([v.id])
    await page.getByRole('button', { name: 'Attach', exact: true }).click()
    const title = (await clips()).find((x) => x.kind === 'title')!
    const kf = title.keyframes.posX
    expect(kf.length).toBeGreaterThan(1)
    expect(kf[0].v).toBeCloseTo(((280 - 640) * 1920) / 1280, -1.3)
    expect(kf[kf.length - 1].v).toBeGreaterThan(400)

    // Hidden: the checkers inside the object are gone, the background is unchanged.
    await page.evaluate((i) => window.__filmfloraPreview!.store.getState().edit((q) => ({ clips: q.clips.filter((x) => x.id !== i) })), title.id)
    await seek(1)
    const before = await sample(320, 180)
    await page.getByRole('button', { name: 'Pixelate', exact: true }).click()
    await settle(900)
    const after = await sample(320, 180)
    const region = (px: number[], x: number, y: number, r: number) => {
      const out: number[] = []
      for (let j = y - r; j < y + r; j++) for (let i = x - r; i < x + r; i++) out.push(...px.slice((j * 320 + i) * 4, (j * 320 + i) * 4 + 4))
      return out
    }
    const [ox, oy] = [Math.round((420 + 80) / 4), Math.round((280 + 120 * Math.sin(2) + 80) / 4)]
    expect(frameDiff(region(before, ox, oy, 14), region(after, ox, oy, 14))).toBeGreaterThan(12)
    expect(frameDiff(region(before, 30, 30, 14), region(after, 30, 30, 14))).toBeLessThan(2)
    await screenshot(page, 'p9-hidden')
  })
})

describe('split screen, compounds and history', () => {
  it('fills two panels', async () => {
    await fresh()
    await filmstrip(await place(join(dir, 'red.mp4'), 0))
    const blue = await makeColorVideo(join(dir, 'blue.mp4'), '0x3050C0')
    await filmstrip(await place(blue, 3))
    await select((await clips()).map((c) => c.id))
    await page.getByRole('button', { name: 'Tools', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Split Screen…' }).click()
    await page.getByRole('radio', { name: 'Side by Side' }).click()
    await screenshot(page, 'p9-split-dialog')
    await page.getByRole('button', { name: 'Apply', exact: true }).click()
    await seek(1)
    const px = await sample()
    expect(at(px, 0.25, 0.7)[0]).toBeGreaterThan(150)
    expect(at(px, 0.75, 0.7)[2]).toBeGreaterThan(150)
    expect(new Set((await clips()).map((c) => c.trackId)).size).toBe(2)
  })

  it('a compound looks and sounds like its contents, and can be edited and separated', async () => {
    await fresh()
    const file = join(dir, 'ramp.mp4')
    await place(file, 0)
    await place(join(dir, 'red.mp4'), 1)
    const red = (await clips()).find((c) => c.name === 'red.mp4')!
    await page.evaluate((id) => window.__filmfloraPreview!.store.getState().setClipProps(id, { scale: 40, opacity: 70 }), red.id)
    await seek(2)
    const before = await sample(320, 180)
    await select((await clips()).map((c) => c.id))
    await page.getByRole('button', { name: 'Tools', exact: true }).click()
    await page.getByRole('menuitem', { name: 'Create Compound Clip' }).click()
    expect((await clips()).map((c) => c.kind).sort()).toEqual(['audio', 'video'])
    await settle(1200)
    expect(frameDiff(before, await sample(320, 180))).toBeLessThan(1.5)
    await until(() => page.evaluate(() => !!window.__filmfloraPreview!.store.getState().media.find((m) => m.compound)?.audio), 30_000)
    const frames = await page.evaluate(() => window.__filmfloraPreview!.store.getState().media.find((m) => m.compound)!.audio!.frames)
    expect(frames / 48000).toBeCloseTo(6, 1)
    await screenshot(page, 'p9-compound')

    await page.locator('[data-kind="video"]').first().dblclick()
    expect(await page.getByRole('navigation', { name: 'Open compound clip' }).count()).toBe(1)
    const inner = (await clips()).find((c) => c.name === 'red.mp4')!
    await page.evaluate((id) => window.__filmfloraPreview!.store.getState().setClipProps(id, { scale: 100, opacity: 100 }), inner.id)
    await page.getByRole('button', { name: 'Back', exact: true }).click()
    await seek(2)
    expect(at(await sample(), 0.5, 0.2)[0]).toBeGreaterThan(150)
    // Undo in the main timeline still works after the visit.
    await page.keyboard.press('Control+z')
    expect((await clips()).length).toBe(3)
    await page.keyboard.press('Control+y')
    const comp = (await clips()).find((c) => c.kind === 'video')!
    await page.locator(`[data-clip-id="${comp.id}"]`).click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Separate Compound Clip' }).click()
    expect((await clips()).length).toBe(3)
    await seek(2)
    expect(at(await sample(), 0.5, 0.2)[0]).toBeGreaterThan(150)
  })

  it('the history panel jumps to any step', async () => {
    const n = (await clips()).length
    await page.getByRole('button', { name: 'History', exact: true }).click()
    const steps = page.getByRole('list', { name: 'History' }).getByRole('button')
    const count = await steps.count()
    expect(count).toBeGreaterThan(3)
    await screenshot(page, 'p9-history')
    await steps.first().click()
    await settle()
    await screenshot(page, 'p9-history2')
    expect(errors).toEqual([])
    expect((await clips()).length).toBe(0)
    await steps.nth(count - 1).click()
    expect((await clips()).length).toBe(n)
    await page.keyboard.press('Escape')
  })

  it('Auto Enhance and lens correction change the picture, without errors', async () => {
    await fresh()
    const dull = join(dir, 'dull.mp4')
    await run(bins().ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=size=1280x720:rate=30:duration=2:c0=#4a5058:c1=#9a948c:speed=0.0001:seed=2', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', dull])
    await filmstrip(await place(dull, 0))
    await select([(await clips())[0].id])
    await seek(1)
    const range = (px: number[]) => {
      const l = px.filter((_, i) => i % 4 === 1).sort((a, b) => a - b)
      return l[Math.floor(l.length * 0.98)] - l[Math.floor(l.length * 0.02)]
    }
    const before = await sample()
    await tab('Video')
    await page.getByRole('switch', { name: 'Enable Auto Enhance' }).click()
    await settle(900)
    const enhanced = await sample()
    await screenshot(page, 'p9-enhanced')
    expect(range(enhanced)).toBeGreaterThan(range(before) * 1.25)
    await page.getByRole('switch', { name: 'Enable Lens Correction' }).click()
    await settle()
    expect(frameDiff(enhanced, await sample())).toBeGreaterThan(1)
    expect(errors).toEqual([])
  })
})
