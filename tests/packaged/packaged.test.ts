import { spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { listPackage } from '@electron/asar'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { MODELS } from '@shared/ai'
import { version } from '../../package.json'
import { screenshot, until } from '../helpers/app'
import { makeAudio, makeTempDir, makeVideo, probeStreams, removeDir } from '../helpers/fixtures'
import { haveModels, modelFiles } from '../helpers/models'

/**
 * The packaged app, driven from outside: the bundled programs, native
 * libraries and workers have to be found inside and beside app.asar.
 */
const EXE = process.env['FILMFLORA_EXE'] ?? resolve(import.meta.dirname, `../../release/${version}/win-unpacked/FilmFlora.exe`)
let proc: ChildProcess
let browser: Browser
let page: Page
let dir: string
let out = ''

describe.skipIf(!existsSync(EXE))('packaged app', () => {
  beforeAll(async () => {
    dir = await makeTempDir('filmflora pakét ')
    const models = join(dir, 'user', 'Models')
    await mkdir(models, { recursive: true })
    await mkdir(join(dir, 'out'))
    if (haveModels('speech-tiny')) for (const f of modelFiles('speech-tiny')) await copyFile(f, join(models, f.split(/[\\/]/).pop()!))
    const began = Date.now()
    proc = spawn(EXE, ['--remote-debugging-port=9333', '--inspect=9334', `--user-data-dir=${join(dir, 'user')}`], { stdio: ['ignore', 'pipe', 'pipe'] })
    proc.stdout!.on('data', (d) => (out += d))
    proc.stderr!.on('data', (d) => (out += d))
    await until(async () => !!(browser = await chromium.connectOverCDP('http://127.0.0.1:9333').catch(() => null as never)))
    await until(async () => !!(page = browser.contexts()[0]?.pages()[0]))
    await page.getByText('Start creating').waitFor()
    process.stdout.write(`\nStart to welcome screen: ${Date.now() - began} ms\n`)
  })
  afterAll(async () => {
    await browser?.close()
    const gone = new Promise((r) => proc.once('exit', r))
    proc.kill()
    await gone
    await new Promise((r) => setTimeout(r, 1000)) // its helper processes let go of their files
    await removeDir(dir)
  })

  it('refuses a debugger and shows its version', async () => {
    expect(out).toContain('DevTools listening') // the remote-debugging port these tests use
    expect(out).not.toContain('Debugger listening')
    expect(await page.evaluate(() => window.filmflora.getAppInfo())).toMatchObject({ version })
    expect(await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe('undefined')
  })

  it('contains the built app and its libraries, not the project folder', () => {
    const inside = listPackage(join(dirname(EXE), 'resources/app.asar'), { isPack: false }).map((f) => f.split(/[\\/]/)[1])
    expect([...new Set(inside)].sort()).toEqual(['node_modules', 'out', 'package.json'])
  })

  it('ships the FFmpeg and FFprobe whose source code it links', async () => {
    const sources = await readFile(join(dirname(EXE), 'FFMPEG-SOURCES.md'), 'utf8')
    for (const name of ['ffmpeg.exe', 'ffprobe.exe']) {
      const sum = createHash('sha256').update(await readFile(join(dirname(EXE), 'resources/app.asar.unpacked/node_modules/ffmpeg-static', name))).digest('hex')
      expect(sources).toContain(`| \`${name}\` | \`${sum}\` |`)
    }
  })

  it('imports, previews on the GPU and exports', async () => {
    const v = join(dir, 'clip é.mp4')
    const a = join(dir, 'song.wav')
    await makeVideo(v)
    await makeAudio(a, 3)
    await page.getByRole('button', { name: 'New Project' }).click()
    await page.waitForFunction(() => !!window.__filmfloraPreview)
    await page.evaluate((p) => window.__filmfloraPreview!.store.getState().importMedia(p, { place: { time: 0 } }), [v, a])
    await until(() => page.evaluate(() => window.__filmfloraPreview!.store.getState().media.every((m) => m.waveform)))
    expect(await page.locator('canvas[data-renderer]').getAttribute('data-renderer')).toBe('webgl2')
    await new Promise((r) => setTimeout(r, 800))
    await screenshot(page, 'p12-packaged')
    await page.evaluate((folder) => localStorage.setItem('filmflora.pref.export', JSON.stringify({ folder })), join(dir, 'out'))
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().openDialog('export'))
    await page.getByRole('button', { name: 'Export', exact: true }).last().click()
    const job = page.getByTestId('export-job').last()
    await until(async () => ['done', 'failed'].includes((await job.getAttribute('data-status').catch(() => ''))!), 60_000)
    expect(await job.getAttribute('data-status'), (await job.textContent()) ?? '').toBe('done')
    const file = join(dir, 'out', (await readdir(join(dir, 'out')))[0])
    const s = await probeStreams(file)
    expect(s.codecs.length).toBe(2)
    expect(s.width).toBe(1920)
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().closeDialog())
  })

  it('runs its worker programs: noise removal', async () => {
    await page.evaluate(() => {
      const s = window.__filmfloraPreview!.store.getState()
      s.setClipProps(s.sequence.clips.find((c) => c.kind === 'audio')!.id, { denoise: true })
    })
    // The cleaned sound is made when it is first needed: on playback.
    await page.getByRole('button', { name: 'Play', exact: true }).click()
    await until(async () => (await readdir(join(dir, 'user'), { recursive: true })).some((f) => /variantxd\w+\.json$/.test(String(f))), 30_000)
  })

  it.skipIf(!haveModels('speech-tiny'))('loads the speech recognizer', async () => {
    const models = await page.evaluate(() => window.filmflora.ai.models())
    expect(models.find((m) => m.id === 'speech-tiny')?.installed).toBe(true)
    const text = await page.evaluate(async () => {
      const id = await window.filmflora.mix.begin()
      await window.filmflora.mix.chunk(id, new Int16Array(48000 * 2 * 2).buffer)
      const t = await window.filmflora.ai.transcribe(id, { model: 'speech-tiny', language: 'en', translate: false }, 'x')
      return JSON.stringify(t)
    })
    expect(text).toContain('{')
  })

  it('a second start hands over to the first', async () => {
    const second = spawn(EXE, [`--user-data-dir=${join(dir, 'user')}`], { stdio: 'ignore' })
    expect(await new Promise((r) => second.once('exit', r))).toBe(0)
    expect((await stat(EXE)).size).toBeGreaterThan(1e6)
    expect(MODELS.length).toBeGreaterThan(0)
  })
})
