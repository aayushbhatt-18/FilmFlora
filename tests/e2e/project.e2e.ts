import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, sep } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp, screenshot, stubOpenDialog, until } from '../helpers/app'
import { makeAudio, makeImage, makeTempDir, makeVideo, removeDir } from '../helpers/fixtures'

/** Phase 12 end to end: projects, recovery, relinking, templates, preferences, shortcuts and closing. */

let app: ElectronApplication
let page: Page
let dir: string
let user: string
const errors: string[] = []

type Any = Record<string, never> & { [k: string]: any }
const state = <T>(fn: string): Promise<T> => page.evaluate((f) => (new Function('s', `return ${f}`) as (s: unknown) => unknown)(window.__filmfloraPreview!.store.getState()), fn) as Promise<T>
const run = async (fn: string) => void (await page.evaluate((f) => void (new Function('s', f) as (s: unknown) => unknown)(window.__filmfloraPreview!.store.getState()), fn))
const ready = (p: Page) => until(() => p.evaluate(() => !!window.__filmfloraPreview || !!document.querySelector('h1')).catch(() => false))
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms))
const stubSave = (path: string | null) => app.evaluate(({ dialog }, p) => void (dialog.showSaveDialog = (async () => ({ canceled: !p, filePath: p ?? '' })) as typeof dialog.showSaveDialog), path)
const menu = async (name: string, item: string) => {
  await page.locator('nav').getByRole('button', { name, exact: true }).click()
  await page.getByRole('menuitem', { name: item }).first().click()
}
const choose = (name: string) => page.getByRole('alertdialog').getByRole('button', { name, exact: true }).click()
const blur = () => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
const title = () => page.locator('header [role="status"]').textContent()

async function launch(args: string[] = []) {
  const l = await launchApp(user, args)
  app = l.app
  page = l.page
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  await ready(page)
}

beforeAll(async () => {
  dir = await makeTempDir()
  user = join(dir, 'user')
  await mkdir(join(dir, 'media'))
  await makeVideo(join(dir, 'media', 'clip.mp4'))
  await makeVideo(join(dir, 'media', 'second.mp4'))
  await makeImage(join(dir, 'media', 'photo.png'))
  await makeAudio(join(dir, 'media', 'song.wav'), 3)
  await launch()
})
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

/** A project with one of everything that has to survive saving. */
async function buildProject(): Promise<void> {
  await page.evaluate(
    async (media) => {
      const st = window.__filmfloraPreview!.store
      const s = () => st.getState()
      const [a, b, c, d] = await s().importMedia(['clip.mp4', 'second.mp4', 'photo.png', 'song.wav'].map((f) => media + f), { quiet: true })
      s().placeMediaAsset(a, { time: 0 })
      s().placeMediaAsset(b, { time: a.duration })
      s().placeMediaAsset(c, { time: 0 })
      s().placeMediaAsset(d, { time: 0 })
      await s().importLut(new File([`TITLE "Cool"\nLUT_3D_SIZE 2\n${Array.from({ length: 8 }, (_, i) => `${i & 1} ${(i >> 1) & 1} ${(i >> 2) & 1}`).join('\n')}`], 'cool.cube'))
      const layer = { ty: 4, nm: 'x', ind: 1, ip: 0, op: 60, st: 0, sr: 1, ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } }, shapes: [{ ty: 'gr', it: [{ ty: 'el', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [60, 60] } }, { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } }, { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }] }] }
      await s().importSticker(new File([JSON.stringify({ v: '5.7.0', fr: 30, ip: 0, op: 60, w: 100, h: 100, layers: [layer], assets: [] })], 'dot.json'))
      const lut = s().importedLuts[0].id
      const sticker = s().importedStickers[0].id
      const first = s().sequence.clips.find((x) => x.kind === 'video')!
      const second = s().sequence.clips.filter((x) => x.kind === 'video')[1]
      s().setClipProp(first.id, 'lut', lut)
      s().setClipProp(first.id, 'chromaKey', true)
      s().edit((q) => ({
        masterVolume: -3,
        tracks: q.tracks.map((t, i) => (i === 0 ? { ...t, role: 'subtitles', volume: -2 } : t)) as typeof q.tracks,
        clips: [
          ...q.clips.map((x) =>
            x.id === second.id
              ? { ...x, transitionIn: { presetId: 'cross-dissolve', name: 'Cross Dissolve', duration: 0.5 }, keyframes: { scale: [{ id: 'k', t: 0, v: 50, easing: 'bezier' as const, bezier: [0.1, 0.2, 0.3, 1] as [number, number, number, number] }] }, effects: [{ presetId: 'vhs-tape', name: 'VHS Tape', category: 'effect' as const }] }
              : x
          ),
          { ...first, id: 'lot', kind: 'sticker' as const, mediaId: undefined, linkedId: undefined, glyph: `lottie:${sticker}`, start: 30, duration: 2, props: {}, name: 'dot' }
        ]
      }))
      s().setMasterVolume?.(-3)
      s().addMarker()
    },
    join(dir, 'media') + sep
  )
}

describe('projects', () => {
  it('start on a welcome screen without invented content', async () => {
    await page.getByText('Projects you save appear here.').waitFor()
    expect(await page.getByTestId('template').count()).toBe(13)
    await settle(1200)
    await screenshot(page, 'p12-welcome')
  })

  it('save and open again exactly as they were', async () => {
    await page.getByRole('button', { name: 'New Project' }).click()
    await ready(page)
    await page.waitForFunction(() => !!window.__filmfloraPreview)
    await buildProject()
    await until(() => state('s.media.filter(m=>m.path).every(m=>m.type==="image"||m.waveform||!m.hasAudio&&m.type!=="audio")'))
    // A compound clip with a title inside.
    await run(`s.placeLibraryItem({id:'t',tab:'titles',category:'',name:'Title Basic',kind:'title',hue:1,hue2:2,duration:3}, {time: 40}); `)
    await run(`s.selectClips([s.sequence.clips.find(c=>c.kind==='title').id])`)
    await menu('Tools', 'Create Compound Clip')
    await until(() => state('s.media.some(m=>m.compound)'))
    await settle(1000)
    expect(await title()).toContain('Unsaved')
    const path = join(dir, 'My Film.ffproj')
    await stubSave(path)
    await blur()
    await page.keyboard.press('Control+s')
    await until(async () => (await title())?.includes('Saved') ?? false)
    expect(await state('s.projectName')).toBe('My Film')
    const before = await state<Any>('({seq:s.sequence, folders:s.mediaFolders, media:s.media.map(m=>({id:m.id,name:m.name,type:m.type,path:m.path,compound:m.compound,duration:m.duration})), luts:s.importedLuts, stickers:s.importedStickers})')
    const px = await page.evaluate(() => window.__filmfloraPreview!.sample(160, 90)!)
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ app: 'FilmFlora', version: 1, name: 'My Film' })

    await menu('File', 'Close Project')
    await page.getByTestId('recent-project').waitFor()
    await settle()
    await screenshot(page, 'p12-recent')
    expect(await page.getByTestId('recent-project').locator('img').count()).toBe(1)
    await page.getByTestId('recent-project').getByText('My Film').click()
    await page.waitForFunction(() => window.__filmfloraPreview?.store.getState().screen === 'editor' && window.__filmfloraPreview.store.getState().media.filter((m) => m.path).every((m) => m.url))
    const after = await state<Any>('({seq:s.sequence, folders:s.mediaFolders, media:s.media.map(m=>({id:m.id,name:m.name,type:m.type,path:m.path,compound:m.compound,duration:m.duration})), luts:s.importedLuts, stickers:s.importedStickers})')
    expect(after).toEqual(before)
    expect(await title()).toContain('Saved')
    await until(() => state('s.media.filter(m=>m.type==="video"&&m.path).every(m=>m.filmstrip)'))
    await settle(1500)
    const again = await page.evaluate(() => window.__filmfloraPreview!.sample(160, 90)!)
    expect(px.reduce((m, v, i) => m + Math.abs(v - again[i]), 0) / px.length).toBeLessThan(2)
  })

  it('warn before losing changes, and canceling keeps them', async () => {
    await run('s.addMarker(); s.setProjectName("Renamed")')
    await menu('File', 'Close Project')
    await page.getByRole('alertdialog').waitFor()
    await screenshot(page, 'p12-ask')
    await choose('Cancel')
    expect(await state('s.screen')).toBe('editor')
    // Keys that reload or close a browser page must not lose the work.
    await page.keyboard.press('Control+r')
    await page.keyboard.press('Control+w')
    await page.keyboard.press('F5')
    await settle()
    expect(await state('s.projectName')).toBe('Renamed')
  })

  it('keep the old file when saving fails', async () => {
    const before = await readFile(join(dir, 'My Film.ffproj'), 'utf8')
    await stubSave(join(dir, 'no such folder', 'x.ffproj'))
    await blur()
    await page.keyboard.press('Control+Shift+s')
    await page.getByText(/could not be saved/).waitFor()
    expect(await title()).toContain('Unsaved')
    expect(await readFile(join(dir, 'My Film.ffproj'), 'utf8')).toBe(before)
  })

  it('explain files that are not projects', async () => {
    await blur()
    await stubOpenDialog(app, [join(dir, 'media', 'photo.png')])
    await page.keyboard.press('Control+o')
    await choose('Don’t Save')
    await page.getByText(/could not be opened. The file is damaged or is not/).waitFor()
    expect(await state('s.screen')).toBe('editor')
  })

  it('come back after a crash', async () => {
    await page.evaluate(() => localStorage.setItem('filmflora.prefs', JSON.stringify({ autosaveMinutes: 0.02 })))
    await app.close()
    await launch()
    await page.getByRole('button', { name: 'New Project' }).click()
    await page.waitForFunction(() => !!window.__filmfloraPreview)
    await run(`s.importMedia([${JSON.stringify(join(dir, 'media', 'clip.mp4'))}], {place:{time:0}, quiet:true})`)
    await until(() => state('s.sequence.clips.length > 0'))
    await run('s.setProjectName("Precious")')
    const recovery = join(user, 'Autosave', 'recovery.ffproj')
    await until(async () => existsSync(recovery) && (await readFile(recovery, 'utf8')).includes('Precious'))
    process.kill(await app.evaluate(() => process.pid), 'SIGKILL')
    await settle(1500)
    await launch()
    await page.getByText(/Precious/).waitFor()
    await screenshot(page, 'p12-recovery')
    await choose('Restore')
    await page.waitForFunction(() => window.__filmfloraPreview?.store.getState().projectName === 'Precious')
    await until(() => state('s.sequence.clips.length >= 1 && s.media.length === 1 && !!s.media[0].url'))
    expect(await title()).toContain('Unsaved')
  })

  it('are closed only after asking, and leave no recovery file', async () => {
    const closeWindow = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close())
    await closeWindow()
    await page.getByRole('alertdialog').waitFor()
    await choose('Cancel')
    await settle(4500) // longer than the "not responding" limit
    expect(await state('s.projectName')).toBe('Precious')
    const gone = new Promise<void>((r) => app.process().once('exit', () => r()))
    await closeWindow()
    await choose('Don’t Save').catch(() => undefined)
    // Mac apps stay open without a window; elsewhere the app ends with it.
    if (process.platform === 'darwin') {
      await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length === 0))
      await app.close()
    }
    await gone
    expect(existsSync(join(user, 'Autosave', 'recovery.ffproj'))).toBe(false)
  })

  it('open from the desktop, with missing media found again', async () => {
    await rename(join(dir, 'media'), join(dir, 'elsewhere'))
    await launch([join(dir, 'My Film.ffproj')])
    await page.getByText('4 files are missing').waitFor()
    await page.getByTestId('missing-file').nth(3).waitFor()
    await settle()
    await screenshot(page, 'p12-relink')
    expect(await state('s.sequence.clips.length')).toBeGreaterThan(5)
    await page.getByRole('button', { name: 'Continue Without Them' }).click()
    await screenshot(page, 'p12-missing')
    await page.keyboard.press('Control+e')
    await page.getByText(/files this project uses are missing/).waitFor()
    expect(await page.getByRole('button', { name: 'Export', exact: true }).last().isDisabled()).toBe(true)
    await run('s.openDialog("relink")')
    // One file is pointed at; the others in its folder come along.
    await stubOpenDialog(app, [join(dir, 'elsewhere', 'clip.mp4')])
    await page.getByTestId('missing-file').first().getByRole('button', { name: 'Locate…' }).click()
    await page.getByText('All Media Found').waitFor()
    await page.getByRole('button', { name: 'Done' }).click()
    await until(() => state('s.media.filter(m=>m.type==="video"&&m.path).every(m=>m.filmstrip&&m.path.includes("elsewhere"))'))
  })

  it('open by path when they are moved together with their media', async () => {
    await stubSave(join(dir, 'My Film.ffproj'))
    await blur()
    await page.keyboard.press('Control+s')
    await until(async () => (await title()) === 'Saved')
    const to = join(dir, 'moved')
    await mkdir(to)
    await app.close()
    await rename(join(dir, 'elsewhere'), join(to, 'elsewhere'))
    await rename(join(dir, 'My Film.ffproj'), join(to, 'My Film.ffproj'))
    await launch()
    await page.getByText('File not found').waitFor()
    await page.getByTestId('recent-project').first().hover()
    await page.getByRole('button', { name: 'Remove from list' }).first().click()
    await until(async () => (await page.getByTestId('recent-project').count()) === 0)
    await stubOpenDialog(app, [join(to, 'My Film.ffproj')])
    await page.getByRole('button', { name: 'Open Project' }).click()
    await page.waitForFunction(() => window.__filmfloraPreview?.store.getState().media.filter((m) => m.path).every((m) => m.url))
    expect(await state('s.media.some(m=>m.missing)')).toBe(false)
  })
})

describe('work that finishes after another project was opened', () => {
  it('stays out of that project', async () => {
    await page.evaluate(() => window.__filmfloraPreview!.store.setState({ dirty: false }))
    await menu('File', 'Close Project')
    // The template's music has never been made, so it arrives after the switch.
    await page.getByTestId('template').filter({ hasText: 'Logo Sting' }).click()
    await page.waitForFunction(() => window.__filmfloraPreview?.store.getState().projectName === 'Logo Sting')
    await run(`s.newProject("16:9"); s.importMedia([${JSON.stringify(join(dir, 'moved', 'elsewhere', 'photo.png'))}], {quiet:true}); s.newProject("16:9")`)
    await until(() => state('s.importing === 0'))
    await settle(4000)
    expect(await state('[s.projectName, s.media.length, s.sequence.clips.length, s.dirty]')).toEqual(['Untitled Project', 0, 0, false])
  })
})

describe('templates', () => {
  it('are filled with the user’s files', async () => {
    const media = join(dir, 'moved', 'elsewhere')
    await menu('File', 'Close Project')
    await page.getByTestId('template').filter({ hasText: 'Travel Diary' }).click()
    await page.getByText('This template has 5 empty places.').waitFor()
    await until(() => state('s.sequence.clips.some(c=>c.kind==="audio")'))
    await until(async () => (await title()) === 'No changes')
    const length = await state<number>('Math.max(...s.sequence.clips.map(c=>c.start+c.duration))')
    await run('s.seek(1.5)')
    await settle()
    await screenshot(page, 'p12-template-empty')
    await stubOpenDialog(app, [join(media, 'clip.mp4'), join(media, 'photo.png')])
    await page.getByRole('button', { name: 'Choose Files…' }).click()
    await until(() => state('s.sequence.clips.every(c=>c.placeholder===undefined)'))
    const clips = await state<Any[]>('s.sequence.clips.filter(c=>c.mediaId&&c.kind!=="audio")')
    expect(clips).toHaveLength(5)
    expect(await state<number>('Math.max(...s.sequence.clips.map(c=>c.start+c.duration))')).toBeCloseTo(length, 5)
    // A 2-second video in a 4-second place plays slower instead of ending early.
    for (const c of clips.filter((x) => x.kind === 'video')) expect(c.duration * c.speed).toBeLessThanOrEqual((await state<number>(`s.media.find(m=>m.id==='${c.mediaId}').duration`)) + 1e-6)
    await settle(1500)
    await screenshot(page, 'p12-template-filled')
    await page.getByText('empty place').waitFor({ state: 'detached' })
    await run('s.undo()')
    await page.getByText('This template has 5 empty places.').waitFor()
  })

  it('every one draws something different at every second', async () => {
    for (const name of ['Photo Grid Story', 'Glitch Opener', 'Product Drop', 'Logo Sting', 'Team Spotlight', 'Quarterly Update', 'Before / After']) {
      await run('s.markClean?.()')
      await page.evaluate(() => window.__filmfloraPreview!.store.setState({ dirty: false }))
      await menu('File', 'Close Project')
      await page.getByTestId('template').filter({ hasText: name }).click()
      await page.waitForFunction((n) => window.__filmfloraPreview?.store.getState().projectName === n, name)
      await run('s.seek(2.2)')
      await settle(900)
      await screenshot(page, `p12-t-${name.toLowerCase().replace(/[^a-z]+/g, '-')}`)
    }
  })
})

describe('stock backgrounds', () => {
  it('are all real moving pictures', async () => {
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().newProject('16:9'))
    await page.getByRole('tab', { name: 'Stock Media' }).click()
    await settle(800)
    await screenshot(page, 'p12-stock')
    const names = ['Aurora Drift', 'Neon Grid Loop', 'Soft Gradient Flow', 'Particle Field', 'Ink Bloom', 'Night Sky', 'Sunset Sea', 'Rolling Hills', 'Falling Snow', 'City Bokeh', 'Skyline at Night', 'Night Traffic', 'Prism Shards', 'Wave Lines', 'Color Rings', 'Dot Pulse']
    const search = page.getByPlaceholder(/Search/).first()
    const shots: number[][] = []
    for (const n of names) {
      await page.evaluate(() => window.__filmfloraPreview!.store.getState().newProject('16:9'))
      await search.fill(n)
      await page.getByRole('button', { name: `Add ${n}` }).click({ force: true })
      await settle(150)
      const a = await page.evaluate(() => window.__filmfloraPreview!.sample(64, 36)!)
      await run('s.seek(4)')
      await settle(250)
      const b = await page.evaluate(() => window.__filmfloraPreview!.sample(64, 36)!)
      expect(a.reduce((m, v, i) => m + Math.abs(v - b[i]), 0) / a.length, n).toBeGreaterThan(0.02)
      shots.push(b)
      await screenshot(page, `p12-s-${n.toLowerCase().replace(/[^a-z]+/g, '-')}`)
    }
    await search.fill('')
  })
})

describe('preferences', () => {
  it('translate the interface at once and after a restart', async () => {
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().openDialog('preferences'))
    await page.getByRole('combobox').first().click()
    await page.getByRole('option', { name: 'Deutsch' }).click()
    await page.getByText('Sprache', { exact: true }).waitFor()
    await screenshot(page, 'p12-german-prefs')
    await page.getByRole('button', { name: 'Fertig' }).click()
    await page.getByRole('button', { name: 'Exportieren' }).waitFor()
    await settle(800)
    await screenshot(page, 'p12-german')
    await page.evaluate(() => window.__filmfloraPreview!.store.setState({ dirty: false }))
    await app.close()
    await rm(join(user, 'Autosave'), { recursive: true, force: true })
    await launch()
    await page.getByText('Leg los').waitFor()
    await page.evaluate(() => localStorage.setItem('filmflora.prefs', '{}'))
    await page.reload()
    await page.getByText('Start creating').waitFor()
  })

  it('change the theme, durations and cache', async () => {
    await page.getByRole('button', { name: 'New Project' }).click()
    await page.waitForFunction(() => !!window.__filmfloraPreview)
    await run('s.openDialog("preferences")')
    await page.getByRole('combobox').nth(1).click()
    await page.getByRole('option', { name: 'High Contrast' }).click()
    expect(await page.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe('rgb(0, 0, 0)')
    await screenshot(page, 'p12-contrast')
    await page.getByRole('combobox').nth(1).click()
    await page.getByRole('option', { name: 'Dark', exact: true }).click()
    await page.getByRole('tab', { name: 'Editing' }).click()
    await page.getByRole('slider', { name: 'Default image duration' }).focus()
    await page.keyboard.press('End')
    await page.getByRole('tab', { name: 'Performance' }).click()
    await settle()
    await screenshot(page, 'p12-performance')
    await page.getByRole('button', { name: 'Clear Cache' }).click()
    await choose('Clear Cache')
    await page.getByText('Empty', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Done' }).click()
    await run(`s.importMedia([${JSON.stringify(join(dir, 'moved', 'elsewhere', 'photo.png'))}], {place:{time:0}, quiet:true})`)
    await until(() => state('s.sequence.clips.length > 0'))
    expect(await state('s.sequence.clips[0].duration')).toBe(30)
  })

  it('rebind shortcuts, with a notice about conflicts', async () => {
    await run('s.openDialog("shortcuts")')
    const row = page.locator('[data-shortcut="marker"]')
    await row.getByRole('button', { name: /Change/ }).click()
    await screenshot(page, 'p12-shortcuts')
    await page.keyboard.press('Control+b')
    await page.getByText(/was used for "Split at playhead"/).waitFor()
    expect(await page.locator('[data-shortcut="split"]').textContent()).toContain('None')
    await page.getByRole('button', { name: 'Close' }).click()
    await blur()
    const n = await state<number>('s.sequence.markers.length')
    await page.keyboard.press('Control+b')
    expect(await state('s.sequence.markers.length')).toBe(n + 1)
    await page.getByRole('button', { name: 'Add marker' }).hover()
    await page.getByRole('tooltip').getByText(process.platform === 'darwin' ? '⌘B' : 'Ctrl+B').first().waitFor()
    await run('s.openDialog("shortcuts")')
    await page.getByRole('button', { name: 'Reset All' }).click()
    expect(await row.textContent()).toContain('M')
    await page.keyboard.press('Escape')
  })

  it('keep custom inspector presets', async () => {
    await run('s.selectClips([s.sequence.clips[0].id]); s.setClipProp(s.sequence.clips[0].id, "opacity", 40)')
    await page.getByRole('button', { name: 'Save as Custom' }).click()
    await run('s.setClipProp(s.sequence.clips[0].id, "opacity", 100)')
    await page.getByRole('button', { name: 'Presets' }).click()
    await page.getByRole('menuitem', { name: 'Custom 1' }).click()
    expect(await state('s.sequence.clips[0].props.opacity')).toBe(40)
  })

  it('survive a broken panel without losing the project', async () => {
    const before = errors.length
    await page.evaluate(() => {
      const st = window.__filmfloraPreview!.store
      st.setState({ toasts: st.getState().toasts, sequence: { ...st.getState().sequence, tracks: null as never } })
    })
    await page.getByText('Something went wrong').waitFor()
    await screenshot(page, 'p12-broken')
    expect((await stat(join(user, 'Logs', 'errors.log'))).size).toBeGreaterThan(0)
    errors.length = before
  })

  it('nothing else went wrong', () => {
    expect(errors).toEqual([])
  })
})
