import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DEFAULT_EXPORT } from '@shared/export'
import { graphics, launchApp, NO_CARD, screenshot, stubOpenDialog, until } from '../helpers/app'
import { decodeFrame, makeColorVideo, makeTempDir, makeVideo, probeStreams, removeDir } from '../helpers/fixtures'

/** Editing as a person does it: dragging from the library, selecting, moving groups, and transitions as things of their own. */

let app: ElectronApplication
let page: Page
let dir: string
const errors: string[] = []
const PX = 40

/** A pause, and then until the page has drawn twice: a slow computer may still be busy after the pause. */
const settle = async (ms = 200) => {
  await new Promise((r) => setTimeout(r, ms))
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(0)))))
}
const state = <T>(fn: string): Promise<T> => page.evaluate((f) => (new Function('s', `return ${f}`) as (s: unknown) => unknown)(window.__filmfloraPreview!.store.getState()), fn) as Promise<T>
const clip = (name: string, kind = 'video') => page.locator(`[data-clip-id][data-kind="${kind}"][aria-label^="${name}"]`)
const start = async (name: string, kind = 'video') => Number(await clip(name, kind).getAttribute('data-start'))
const length = async (name: string, kind = 'video') => Number(await clip(name, kind).getAttribute('data-duration'))
const track = (name: string, kind = 'video') => clip(name, kind).getAttribute('data-track')
const transition = () => page.locator('[data-transition]')
const selected = async () => (await state<string[]>('s.sequence.clips.filter(c=>s.selectedClipIds.includes(c.id)&&c.kind!=="audio").map(c=>c.name)')).sort()
const libTab = (name: string) => page.getByRole('tab', { name, exact: true }).first().click()
const card = async (tab: string, name: string) => {
  await libTab(tab)
  await page.getByPlaceholder(`Search ${tab.toLowerCase()}`).fill(name)
  return inView(page.locator('.ff-card').filter({ has: page.getByTitle(name, { exact: true }) }).first())
}
/** A small window shows only part of the library: scroll to the card first, as a person would. */
const inView = async (l: Locator) => {
  await l.scrollIntoViewIfNeeded()
  return l
}
const media = (name: string) => inView(page.locator(`[title^="${name}"]`).first())
const at = async (l: Locator, fx = 0.5, fy = 0.5) => {
  const b = (await l.boundingBox())!
  return { x: b.x + b.width * fx, y: b.y + b.height * fy }
}
interface Point {
  x: number
  y: number
}
async function drag(from: Point, to: Point, beforeUp?: () => Promise<void>) {
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++) await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12)
  // A hand keeps moving a little; entering an element and hovering over it are separate events.
  await page.mouse.move(to.x + 1, to.y)
  await page.mouse.move(to.x, to.y)
  await settle(60)
  try {
    await beforeUp?.()
  } finally {
    await page.mouse.up()
    await settle()
  }
}
const near = (a: number, b: number, tol = 1 / 60) => expect(Math.abs(a - b), `${a} vs ${b}`).toBeLessThan(tol)
const key = async (k: string) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await page.keyboard.press(k)
  await settle(80)
}

beforeAll(async () => {
  dir = await makeTempDir('workflow-')
  // 97 frames at 24 fps is not a whole number of frames, like most real footage.
  const files = [await makeColorVideo(join(dir, 'red.mp4'), '0xC03030', 4.04, 24), await makeColorVideo(join(dir, 'blue.mp4'), '0x3050C0', 4), await makeVideo(join(dir, 'pattern.mp4'), { seconds: 4 })]
  ;({ app, page } = await launchApp(join(dir, 'user')))
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  // The editor opening for the first time on a cold computer may take longer than anything after it.
  await page.getByRole('button', { name: 'New Project', exact: true }).click()
  page.setDefaultTimeout(5000)
  await stubOpenDialog(app, files)
  await page.keyboard.press('Control+i')
  await until(async () => (await page.locator('[title^="pattern.mp4"]').count()) > 0)
})
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('placing media', () => {
  it('drops snap to the start of the timeline and to the end of the last clip, showing where they land', async () => {
    const lane = page.locator('[data-lane]').nth(1)
    await drag(await at(await media('red.mp4')), { ...(await at(lane)), x: (await lane.boundingBox())!.x + 5 })
    expect(await start('red.mp4')).toBe(0)
    const end = await length('red.mp4')
    await drag(await at(await media('pattern.mp4')), { ...(await at(lane)), x: (await lane.boundingBox())!.x + end * PX + 6 }, async () => {
      near(Number(await page.locator('[data-drop-ghost]').getAttribute('data-drop-ghost')), end, 1e-3)
    })
    near(await start('pattern.mp4'), end, 1e-3)
    expect(await track('pattern.mp4')).toBe(await track('red.mp4'))
    await key('Control+z')
  })

  it('clips added at the end stay on the same track and touch', async () => {
    await key('End')
    await page.locator('[title^="blue.mp4"]').first().dblclick()
    await settle()
    expect(await track('blue.mp4')).toBe(await track('red.mp4'))
    near(await start('blue.mp4'), await length('red.mp4'), 1e-3)
  })
})

describe('effects', () => {
  it('drag onto a clip, which is highlighted and named first, and then show on it', async () => {
    const c = await card('Effects', 'Gaussian Haze')
    await drag(await at(c), await at(clip('red.mp4')), async () => {
      expect(await page.locator('[data-drop-label]').textContent()).toBe('Apply Gaussian Haze')
      expect(await clip('red.mp4').locator('[data-drop-label]').count()).toBe(1)
      await screenshot(page, 'w1-effect-drag')
    })
    expect(await page.locator('[data-drop-label]').count()).toBe(0)
    expect(await clip('red.mp4').locator('[data-effect-chip]').textContent()).toBe('Gaussian Haze')
    expect(await clip('blue.mp4').locator('[data-effect-chip]').count()).toBe(0)
    await page.locator('[data-applied="gaussian-haze"]').waitFor()
  })

  it('dropped on the sound of a video go to its picture', async () => {
    await key('Escape')
    // Give the pattern clip its own place after the others.
    await key('End')
    await libTab('Media')
    await page.locator('[title^="pattern.mp4"]').first().dblclick()
    await settle()
    await drag(await at(await card('Effects', 'VHS Tape')), await at(clip('pattern.mp4', 'audio')))
    expect(await clip('pattern.mp4').locator('[data-effect-chip="vhs-tape"]').count()).toBe(1)
  })

  it('can be replaced by dropping on them, removed with Delete, and undone', async () => {
    const chip = () => clip('red.mp4').locator('[data-effect-chip]')
    await drag(await at(await card('Filters', 'Noir')), await at(chip()))
    const names = await chip().allTextContents()
    expect(names).toHaveLength(1)
    expect(names[0]).not.toBe('Gaussian Haze')
    await chip().click()
    await key('Delete')
    expect(await chip().count()).toBe(0)
    expect(await clip('red.mp4').count()).toBe(1)
    await key('Control+z')
    expect(await chip().count()).toBe(1)
    await key('Control+z')
    expect(await chip().textContent()).toBe('Gaussian Haze')
  })

  it('can be turned off, replaced and removed from the clip menu', async () => {
    await clip('red.mp4').click({ button: 'right', position: { x: 60, y: 8 } })
    await page.getByRole('menuitem', { name: 'Effects' }).hover()
    await page.getByRole('menuitem', { name: 'Gaussian Haze' }).hover()
    await page.getByRole('menuitem', { name: 'Replace Effect…' }).click()
    await (await card('Effects', 'VHS Tape')).dblclick()
    expect(await clip('red.mp4').locator('[data-effect-chip]').allTextContents()).toEqual(['VHS Tape'])
    await key('Control+z')
    expect(await clip('red.mp4').locator('[data-effect-chip]').allTextContents()).toEqual(['Gaussian Haze'])
  })
})

describe('transitions', () => {
  it('dropped near the end of a clip go across that cut and are drawn there for as long as they play', async () => {
    await drag(await at(await card('Transitions', 'Cross Dissolve')), await at(clip('red.mp4'), 0.93), async () => {
      const mark = page.locator('[data-transition-drop]')
      expect(await mark.textContent()).toBe('Cross Dissolve')
      const m = (await mark.boundingBox())!
      expect(Math.abs(m.x + m.width / 2 - (await clip('blue.mp4').boundingBox())!.x)).toBeLessThan(2)
      await screenshot(page, 'w2-transition-drop')
    })
    expect(await transition().count()).toBe(1)
    const t = (await transition().boundingBox())!
    const b = (await clip('blue.mp4').boundingBox())!
    expect(Math.abs(t.x + t.width / 2 - b.x)).toBeLessThan(2) // half on each clip
    expect(Math.abs(t.width - PX)).toBeLessThan(2) // 1 s
    expect(await transition().getAttribute('aria-pressed')).toBe('true')
    expect(await selected()).toEqual([])
    await screenshot(page, 'w2-transition')
  })

  it('play exactly where they are drawn', async () => {
    const cut = await start('blue.mp4')
    const colour = async (t: number) => {
      await page.evaluate((x) => window.__filmfloraPreview!.store.getState().seek(x), t)
      await settle(500)
      const px = await page.evaluate(() => window.__filmfloraPreview!.sample(32, 18)!)
      return [px[(9 * 32 + 16) * 4], px[(9 * 32 + 16) * 4 + 2]]
    }
    const [r0, b0] = await colour(cut - 0.6)
    expect(r0).toBeGreaterThan(b0 + 80)
    // Blue is already coming in over the end of the red clip, and red still going out over the start of the blue one.
    const [ra, ba] = await colour(cut - 0.3)
    expect(ra).toBeGreaterThan(ba)
    expect(ba).toBeGreaterThan(b0 + 8)
    const [r1, b1] = await colour(cut)
    expect(Math.abs(r1 - b1)).toBeLessThan(70) // half red, half blue
    const [rc, bc] = await colour(cut + 0.3)
    expect(bc).toBeGreaterThan(rc)
    const [r2, b2] = await colour(cut + 0.6)
    expect(rc).toBeGreaterThan(r2 + 8)
    expect(b2).toBeGreaterThan(r2 + 80)
  })

  it('change length by dragging their edge and from the menu', async () => {
    await key('Home') // so the edge doesn't snap to the playhead
    const b = (await transition().boundingBox())!
    await drag({ x: b.x + b.width - 3, y: b.y + b.height / 2 }, { x: b.x + b.width - 3 + PX / 4, y: b.y + b.height / 2 })
    near(Number(await transition().getAttribute('data-duration')), 1.5, 0.05) // a quarter second more on both sides
    await drag({ x: b.x - PX / 4 + 3, y: b.y + b.height / 2 }, { x: b.x + 3, y: b.y + b.height / 2 })
    near(Number(await transition().getAttribute('data-duration')), 1, 0.05)
    await key('Control+z')
    await transition().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Change Duration' }).hover()
    await page.getByRole('menuitem', { name: '0.5 s', exact: true }).click()
    near(Number(await transition().getAttribute('data-duration')), 0.5)
    await key('Control+z')
    near(Number(await transition().getAttribute('data-duration')), 1.5, 0.05)
  })

  it('edit: a custom length is typed in the Inspector', async () => {
    await transition().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Change Duration' }).hover()
    await page.getByRole('menuitem', { name: 'Custom…' }).click()
    await settle(300)
    await page.keyboard.type('0.8')
    await page.keyboard.press('Enter')
    near(Number(await transition().getAttribute('data-duration')), 0.8)
  })

  it('are replaced from the menu and from the library, keeping their length', async () => {
    await transition().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Replace Transition' }).hover()
    await page.getByRole('menuitem', { name: 'Push Left' }).click()
    expect(await transition().getAttribute('data-preset')).toBe('push-left')
    await transition().click()
    await (await card('Transitions', 'Cube Turn')).dblclick()
    expect(await transition().getAttribute('data-preset')).toBe('cube-turn')
    near(Number(await transition().getAttribute('data-duration')), 0.8)
    expect(await transition().count()).toBe(1)
    await key('Control+z')
    expect(await transition().getAttribute('data-preset')).toBe('push-left')
  })

  it('are deleted with Delete, Backspace, the menu and the toolbar, leaving the clips alone', async () => {
    const clips = await state('JSON.stringify(s.sequence.clips.map(c=>[c.id,c.start,c.duration,c.sourceIn]))')
    const gone = async () => {
      expect(await transition().count()).toBe(0)
      expect(await state('JSON.stringify(s.sequence.clips.map(c=>[c.id,c.start,c.duration,c.sourceIn]))')).toBe(clips)
      expect(await state('s.sequence.clips.some(c=>c.transitionIn||Object.keys(c.props).some(k=>k.startsWith("tr.")))')).toBe(false)
      await key('Control+z')
      expect(await transition().count()).toBe(1)
    }
    for (const k of ['Delete', 'Backspace']) {
      await transition().click()
      await key(k)
      await gone()
    }
    await transition().click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Delete Transition' }).click()
    await gone()
    await transition().click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await gone()
    await key('Control+Shift+Z')
    expect(await transition().count()).toBe(0)
    await key('Control+z')
  })
})

describe('selecting several clips', () => {
  // Command on a Mac, where Ctrl+click is a right-click.
  it('Ctrl+click adds and takes away', async () => {
    await clip('red.mp4').click({ position: { x: 60, y: 8 } })
    await clip('blue.mp4').click({ modifiers: ['ControlOrMeta'], position: { x: 60, y: 8 } })
    await clip('pattern.mp4').click({ modifiers: ['ControlOrMeta'], position: { x: 60, y: 8 } })
    expect(await selected()).toEqual(['blue.mp4', 'pattern.mp4', 'red.mp4'])
    await clip('pattern.mp4').click({ modifiers: ['ControlOrMeta'], position: { x: 60, y: 8 } })
    expect(await selected()).toEqual(['blue.mp4', 'red.mp4'])
  })

  it('a rectangle can start below the tracks, selects live, adds with Ctrl, and Escape undoes it', async () => {
    await key('Escape')
    const scroll = (await page.locator('[data-timeline-scroll]').boundingBox())!
    // Near the edges the timeline scrolls along, further on a slow computer: start at the top, and aim again at where the clip is now.
    const top = () => page.evaluate(() => document.querySelector('[data-timeline-scroll]')!.scrollTo(0, 0))
    const aim = async (name: string, fx: number) => {
      const p = await at(clip(name), fx)
      await page.mouse.move(p.x, p.y)
      await settle(60)
    }
    await top()
    const low = { x: (await at(clip('blue.mp4'), 0.5)).x, y: scroll.y + scroll.height - 16 }
    expect(await page.evaluate((p) => !document.elementFromPoint(p.x, p.y)?.closest('[data-clip-id]'), low)).toBe(true)
    await drag(low, await at(clip('red.mp4'), 0.4), async () => {
      await aim('red.mp4', 0.4)
      expect(await selected()).toEqual(['blue.mp4', 'red.mp4'])
      expect(await page.locator('[data-marquee]').count()).toBe(1)
      await screenshot(page, 'w3-marquee')
    })
    expect(await page.locator('[data-marquee]').count()).toBe(0)
    expect(await selected()).toEqual(['blue.mp4', 'red.mp4'])
    await top()
    await page.keyboard.down('ControlOrMeta')
    await drag({ x: (await at(clip('pattern.mp4'), 0.6)).x, y: low.y }, await at(clip('pattern.mp4'), 0.5), () => aim('pattern.mp4', 0.5))
    await page.keyboard.up('ControlOrMeta')
    expect(await selected()).toEqual(['blue.mp4', 'pattern.mp4', 'red.mp4'])
    await top()
    await drag(low, await at(clip('red.mp4'), 0.9), async () => {
      await aim('red.mp4', 0.9)
      expect(await selected()).not.toContain('pattern.mp4')
      await page.keyboard.press('Escape')
    })
    expect(await selected()).toEqual(['blue.mp4', 'pattern.mp4', 'red.mp4'])
  })

  it('selects clips that are scrolled out of sight as well', async () => {
    await key('Escape')
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().setPxPerSec(400))
    await page.evaluate(() => document.querySelector('[data-timeline-scroll]')!.scrollTo(0, 0))
    await settle()
    const lane = (await page.locator('[data-lane]').first().boundingBox())!
    const right = (await page.locator('[data-timeline-scroll]').boundingBox())!
    await page.mouse.move(lane.x + 100, lane.y + 10)
    await page.mouse.down()
    await page.mouse.move(right.x + right.width - 8, lane.y + 100, { steps: 5 })
    try {
      await until(async () => (await selected()).length === 3, 15_000) // the timeline scrolls along
      await page.mouse.up()
      expect(await selected()).toHaveLength(3)
    } finally {
      await page.mouse.up()
      await page.evaluate(() => window.__filmfloraPreview!.store.getState().setPxPerSec(40))
      await page.evaluate(() => document.querySelector('[data-timeline-scroll]')!.scrollTo(0, 0))
      await settle()
    }
  })
})

describe('the menu of a selected clip', () => {
  it('acts on everything selected', async () => {
    await key('Control+a')
    await clip('blue.mp4').click({ button: 'right', position: { x: 100, y: 8 } })
    expect(await selected()).toHaveLength(3)
    await page.getByRole('menuitem', { name: 'Mute', exact: true }).click()
    expect(await state('s.sequence.clips.filter(c=>c.muted).length')).toBe(4)
    await key('Control+z')
    await clip('blue.mp4').click({ button: 'right', position: { x: 100, y: 8 } })
    await page.getByRole('menuitem', { name: 'Delete', exact: false }).first().click()
    expect(await state('s.sequence.clips.length')).toBe(0)
    await key('Control+z')
    expect(await state('s.sequence.clips.length')).toBe(4)
  })
})

describe('moving a group', () => {
  const snapshot = () => state<[string, string, number, string][]>('s.sequence.clips.map(c=>[c.name,c.kind,c.start,c.trackId])')
  it('dragging one selected clip moves all of them, with their sound, as one undo step', async () => {
    await key('Control+a')
    const before = await snapshot()
    const steps = await state<number>('s.past.length')
    const from = await at(clip('blue.mp4'), 0.6, 0.15)
    await drag(from, { x: from.x + 2 * PX, y: from.y }, async () => {
      await screenshot(page, 'w4-group')
      near(await start('red.mp4'), 2)
    })
    const after = await snapshot()
    after.forEach((c, i) => near(c[2] - before[i][2], 2))
    expect(after).toHaveLength(before.length)
    expect(await state('s.past.length')).toBe(steps + 1)
    expect(await selected()).toHaveLength(3)
    expect(await transition().count()).toBe(1)
    await key('Control+z')
    expect(await snapshot()).toEqual(before)
    await key('Control+Shift+Z')
    expect(await snapshot()).toEqual(after)
  })

  it('moves to another track together, keeping the arrangement', async () => {
    const before = await snapshot()
    const from = await at(clip('blue.mp4'), 0.6, 0.15)
    const top = await at(page.locator('[data-lane]').first())
    await drag(from, { x: from.x, y: top.y })
    const ids = new Set([await track('red.mp4'), await track('blue.mp4'), await track('pattern.mp4')])
    expect(ids.size).toBe(1)
    expect(await track('red.mp4')).toBe(await page.locator('[data-lane]').first().getAttribute('data-lane'))
    ;(await snapshot()).forEach((c, i) => near(c[2], before[i][2]))
    await key('Control+z')
  })

  it('a clip dropped onto another is put beside it, and neither loses anything', async () => {
    await key('Escape')
    const clips = await state<number>('s.sequence.clips.length')
    const len = await length('red.mp4')
    const from = await at(clip('pattern.mp4'), 0.5, 0.15)
    await drag(from, await at(clip('red.mp4'), 0.4, 0.15))
    expect(await state('s.sequence.clips.length')).toBe(clips)
    near(await length('red.mp4'), len, 1e-3)
    const [p, r] = [await start('pattern.mp4'), await start('red.mp4')]
    const ends = p + (await length('pattern.mp4')) <= r + 1e-3 || p >= r + len - 1e-3
    expect(ends).toBe(true)
    near(await start('pattern.mp4', 'audio'), p, 1e-3)
    await key('Control+z')
  })
})

describe('after saving', () => {
  it('effects, transitions and positions are the same when the project is opened again; deleted ones stay away', async () => {
    // Add a transition and delete it again: it must not come back.
    await (await card('Transitions', 'Iris Circle')).waitFor()
    await drag(await at(await card('Transitions', 'Iris Circle')), await at(clip('pattern.mp4'), 0.1, 0.15))
    expect(await transition().count()).toBe(2)
    await key('Delete')
    expect(await transition().count()).toBe(1)
    const before = await state('JSON.stringify(s.sequence.clips)')
    const file = join(dir, 'flow.ffproj')
    await app.evaluate(({ dialog }, p) => void (dialog.showSaveDialog = (async () => ({ canceled: false, filePath: p })) as typeof dialog.showSaveDialog), file)
    await key('Control+s')
    await until(async () => !(await state<boolean>('s.dirty')))
    await key('Control+n')
    await page.getByRole('button', { name: 'New Project', exact: true }).waitFor()
    await stubOpenDialog(app, [file])
    await page.keyboard.press('Control+o')
    await until(async () => (await page.locator('[data-clip-id]').count()) > 0)
    const open = JSON.parse(await state('JSON.stringify(s.sequence.clips)')) as Record<string, unknown>[]
    const plain = (c: Record<string, unknown>) => [c.id, c.name, c.start, c.duration, c.trackId, c.effects, c.transitionIn, c.props, c.linkedId]
    expect(open.map(plain)).toEqual((JSON.parse(before as string) as Record<string, unknown>[]).map((c) => JSON.parse(JSON.stringify(plain(c), (_k, v: unknown) => v ?? null)) as unknown[]).map((c) => c.map((v) => v ?? undefined)))
    expect(await transition().count()).toBe(1)
    expect(await clip('red.mp4').locator('[data-effect-chip]').count()).toBe(1)
  })

  it('the exported file contains the transition', async ({ skip }) => {
    skip((await graphics(page)) === 'none', NO_CARD)
    const out = join(dir, 'out')
    await page.evaluate(([s, f]) => localStorage.setItem('filmflora.pref.export', JSON.stringify({ settings: s, folder: f })), [{ ...DEFAULT_EXPORT, resolution: '720p' }, out] as const)
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().openDialog('export'))
    await page.getByRole('button', { name: 'Local', exact: true }).click()
    await page.getByLabel('File name').fill('flow')
    await page.getByRole('button', { name: 'Export', exact: true }).last().click()
    const job = page.locator('[data-testid="export-job"]').last()
    await job.waitFor()
    await until(async () => !['waiting', 'running'].includes((await job.getAttribute('data-status'))!), 110_000)
    expect(await job.getAttribute('data-status')).toBe('done')
    const file = join(out, (await readdir(out))[0])
    const info = await probeStreams(file)
    expect(info.codecs).toContain('h264')
    expect(info.codecs).toContain('aac')
    near(info.duration, await state<number>('Math.max(...s.sequence.clips.map(c=>c.start+c.duration))'), 0.1)
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().closeDialog())
    // Push Left: in the middle, the new picture fills the right half.
    const cut = await start('blue.mp4')
    const frame = await decodeFrame(file, Math.round(cut * 30), 32, 18)
    const px = (x: number) => [frame[(9 * 32 + x) * 4], frame[(9 * 32 + x) * 4 + 2]]
    const [lr, lb] = px(3)
    const [rr, rb] = px(28)
    expect(lr).toBeGreaterThan(lb + 60)
    expect(rb).toBeGreaterThan(rr + 60)
  })

  it('nothing was logged as an error', () => expect(errors).toEqual([]))
})

describe('a small window', () => {
  it('keeps the timecode clear of the playback buttons', async () => {
    const resize = (w: number, h: number) => app.evaluate(({ BrowserWindow }, [x, y]) => BrowserWindow.getAllWindows()[0].setSize(x, y), [w, h])
    const [w, h] = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getSize())
    await resize(1100, 680)
    await settle(400)
    const total = (await page.locator('[data-timecodes]').boundingBox())!
    const first = (await page.getByRole('button', { name: 'Previous frame' }).boundingBox())!
    expect(total.x + total.width).toBeLessThanOrEqual(first.x)
    await resize(w, h)
    await settle(400)
  })
})

describe('library tabs', () => {
  it('that do not fit can be reached with an arrow', async () => {
    await libTab('Media')
    const more = page.getByRole('button', { name: 'More tabs' })
    while (await more.isVisible()) {
      await more.click()
      await settle(500)
    }
    const ai = page.getByRole('tablist').first().getByRole('tab').last()
    const box = (await ai.boundingBox())!
    const panel = (await page.getByRole('tablist').first().boundingBox())!
    expect(box.x + box.width).toBeLessThanOrEqual(panel.x + panel.width + 1)
    await screenshot(page, 'w5-tabs')
  })
})
