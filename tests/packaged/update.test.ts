import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { dirname, join, resolve } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { version } from '../../package.json'
import { screenshot, until } from '../helpers/app'
import { makeTempDir, removeDir } from '../helpers/fixtures'

/**
 * The packaged app finds, downloads, checks and starts an update from a server
 * on this computer. The "installer" is a stand-in that only writes down how it
 * was started: nothing is installed.
 */
const EXE = process.env['FILMFLORA_EXE'] ?? resolve(import.meta.dirname, `../../release/${version}/win-unpacked/FilmFlora.exe`)
const CSC = join(process.env['WINDIR'] ?? 'C:/Windows', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
const CONFIG = join(dirname(EXE), 'resources/app-update.yml')
const CACHE = 'filmflora-update-test'

let dir: string
let server: Server
let proc: ChildProcess
let browser: Browser
let page: Page
let original: string
let installer: Buffer
let sum: string
const asked: { url: string; headers: string }[] = []
const button = () => page.getByRole('button', { name: 'Update', exact: true })
const started = () => existsSync(join(dir, 'started.txt'))

describe.skipIf(!existsSync(EXE) || !existsSync(CSC))('updating the packaged app', () => {
  beforeAll(async () => {
    dir = await makeTempDir('filmflora-update-')
    const source = join(dir, 'installer.cs')
    await writeFile(source, `class P { static void Main(string[] a) { System.IO.File.WriteAllText(@"${join(dir, 'started.txt')}", string.Join(" ", a)); } }`)
    execFileSync(CSC, ['/nologo', '/target:winexe', `/out:${join(dir, 'installer.exe')}`, source])
    installer = await readFile(join(dir, 'installer.exe'))
    sum = createHash('sha512').update('something else').digest('base64')
    server = createServer((req, res) => {
      asked.push({ url: req.url!, headers: JSON.stringify(req.headers) })
      if (req.url!.startsWith('/latest.yml')) res.end(`version: 99.0.0\nfiles:\n  - url: new.exe\n    sha512: ${sum}\n    size: ${installer.length}\npath: new.exe\nsha512: ${sum}\nreleaseDate: '2026-01-01T00:00:00.000Z'\n`)
      else if (req.url === '/new.exe') res.end(installer)
      else res.writeHead(404).end()
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    original = await readFile(CONFIG, 'utf8')
    await writeFile(CONFIG, `provider: generic\nurl: http://127.0.0.1:${(server.address() as AddressInfo).port}/\nupdaterCacheDirName: ${CACHE}\n`)
    proc = spawn(EXE, ['--remote-debugging-port=9335', `--user-data-dir=${join(dir, 'user')}`], { stdio: 'ignore' })
    await until(async () => !!(browser = await chromium.connectOverCDP('http://127.0.0.1:9335').catch(() => null as never)))
    await until(async () => !!(page = browser.contexts()[0]?.pages()[0]))
    await page.getByText('Start creating').waitFor()
  })
  afterAll(async () => {
    await browser?.close().catch(() => undefined)
    if (proc && proc.exitCode === null) {
      const gone = new Promise((r) => proc.once('exit', r))
      proc.kill()
      await gone
    }
    server?.close()
    if (original) await writeFile(CONFIG, original)
    await rm(join(process.env['LOCALAPPDATA']!, CACHE), { recursive: true, force: true })
    await new Promise((r) => setTimeout(r, 1000))
    await removeDir(dir)
  })

  it('is built to look at the GitHub releases', () => {
    expect(original).toMatch(/provider: github/)
  })

  it('shows the button by itself when there is a newer version, and downloads nothing yet', async () => {
    await button().waitFor({ timeout: 20_000 })
    await screenshot(page, 'u3-packaged')
    expect(asked.map((a) => a.url.split('?')[0])).toEqual(['/latest.yml'])
    expect(asked[0].headers).not.toMatch(/staging-user-id":"[^"]/)
    expect(asked[0].headers).not.toMatch(/x-user-staging-id":"[^"]/)
  })

  it('refuses a file that is not the published one', async () => {
    await button().click()
    await page.getByText('The downloaded file was damaged, so it was not installed').waitFor()
    expect(await button().count()).toBe(1)
    expect(started()).toBe(false)
  })

  it('asks about unsaved work, and installs nothing when that is cancelled', async () => {
    sum = createHash('sha512').update(installer).digest('base64')
    await page.reload() // looks again on its own only after hours
    await page.getByText('Start creating').waitFor()
    await page.evaluate(() => window.filmflora.update.check())
    await page.getByRole('button', { name: 'New Project', exact: true }).click()
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().placeLibraryItem({ kind: 'title', id: 'basic/headline', name: 'Headline' }, { time: 1 }))
    await button().click()
    await page.getByRole('button', { name: 'Restart and Update' }).click()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await new Promise((r) => setTimeout(r, 1500))
    expect(started()).toBe(false)
    expect(proc.exitCode).toBe(null)
  })

  it('then closes and starts the installer, which opens the app again', async () => {
    const gone = new Promise((r) => proc.once('exit', r))
    await button().click()
    await page.getByRole('button', { name: 'Restart and Update' }).click()
    await page.getByRole('button', { name: /^Don.t Save$/ }).click()
    expect(await gone).toBe(0)
    await until(async () => started())
    expect((await readFile(join(dir, 'started.txt'), 'utf8')).trim()).toMatch(/^--updated \/S --force-run/)
  })
})
