import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { UpdateState } from '@shared/ipc'
import { launchApp, screenshot } from '../helpers/app'
import { makeTempDir, removeDir } from '../helpers/fixtures'

/** The Update button, with the updater's answers made up here. tests/packaged downloads a real update. */

let app: ElectronApplication
let page: Page
let dir: string

/** Answers of the updater; what was called is counted in the main process. */
const updater = (answers: { check?: UpdateState; download?: UpdateState; state?: UpdateState }) =>
  app.evaluate(({ ipcMain }, a) => {
    const g = globalThis as unknown as { calls: string[] }
    g.calls = []
    for (const k of ['state', 'check', 'download', 'install'] as const) {
      ipcMain.removeHandler(`update:${k}`)
      ipcMain.handle(`update:${k}`, () => {
        if (k !== 'state') g.calls.push(k)
        return (a as Record<string, unknown>)[k]
      })
    }
  }, answers)
const tell = (s: UpdateState) => app.evaluate(({ BrowserWindow }, x) => BrowserWindow.getAllWindows()[0].webContents.send('update:state', x), s)
const calls = () => app.evaluate(() => (globalThis as unknown as { calls: string[] }).calls)
const button = () => page.getByRole('button', { name: 'Update', exact: true })
const available: UpdateState = { status: 'available', version: '9.9.9' }
const ready: UpdateState = { status: 'ready', version: '9.9.9' }

beforeAll(async () => {
  dir = await makeTempDir('updates-')
  ;({ app, page } = await launchApp(join(dir, 'user')))
})
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('updates', () => {
  it('say so when this copy can’t update itself', async () => {
    expect(await page.evaluate(() => window.filmflora.update.check())).toEqual({ status: 'unsupported' })
    expect(await button().count()).toBe(0)
  })

  it('show one Update button on the welcome screen, which downloads and installs', async () => {
    await updater({ state: available, download: ready })
    await tell(available)
    await button().waitFor()
    await screenshot(page, 'u1-welcome')
    await button().click()
    await expect.poll(calls).toEqual(['download', 'install'])
    await tell({ status: 'downloading', version: '9.9.9', progress: 0.42 })
    await page.getByTestId('update-progress').getByText('42%').waitFor()
    expect(await button().count()).toBe(0)
  })

  it('ask before closing an open project, and can wait', async () => {
    await page.getByRole('button', { name: 'New Project', exact: true }).click()
    await page.evaluate(() => window.__filmfloraPreview!.store.getState().setProjectName('A rather long project name for a small window'))
    await updater({ state: ready })
    await tell(ready)
    await button().click()
    await page.getByRole('alertdialog').getByText('Update to version 9.9.9 now?').waitFor()
    await screenshot(page, 'u2-editor')
    // Even a long name leaves room for the button in a small window.
    const name = (await page.getByLabel('Project name').boundingBox())!
    expect(name.x + name.width + 20).toBeLessThan((await page.locator('header button', { hasText: 'Update' }).boundingBox())!.x)
    await page.getByRole('button', { name: 'Later', exact: true }).click()
    expect(await calls()).toEqual([])
    await button().click()
    await page.getByRole('button', { name: 'Restart and Update' }).click()
    await expect.poll(calls).toEqual(['install'])
  })

  it('explain failures and keep the button for another try', async () => {
    await updater({ state: available, download: { ...available, error: 'There is not enough free space' } })
    await tell(available)
    await button().click()
    await page.getByText('The update could not be installed. There is not enough free space.').waitFor()
    expect(await calls()).toEqual(['download'])
    expect(await button().count()).toBe(1)
  })

  it('can be looked for from the Help menu', async () => {
    await updater({ check: { status: 'current' } })
    await tell({ status: 'current' })
    expect(await button().count()).toBe(0)
    // The smallest window, where the long name of the test before must not cover the menus.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1100, 700))
    await expect.poll(() => page.evaluate(() => innerWidth)).toBeLessThanOrEqual(1100)
    const help = page.locator('nav').getByRole('button', { name: 'Help', exact: true })
    const menu = (await help.boundingBox())!
    const name = (await page.getByLabel('Project name').boundingBox())!
    expect(menu.x + menu.width).toBeLessThan(name.x)
    expect(name.width).toBeGreaterThan(60)
    await screenshot(page, 'u3-small-window')
    await help.click()
    await page.getByRole('menuitem', { name: 'Check for Updates…' }).click()
    await page.getByText('FilmFlora is up to date.').waitFor()
  })

  it('are not looked for automatically when that is turned off', async () => {
    const look = async (on: boolean) => {
      await page.evaluate((v) => localStorage.setItem('filmflora.prefs', JSON.stringify({ updateChecks: v })), on)
      await updater({ state: { status: 'idle' }, check: { status: 'current' } })
      await page.reload()
      await page.getByText('Start creating').waitFor()
      await new Promise((r) => setTimeout(r, 7000))
      return calls()
    }
    expect(await look(false)).toEqual([])
    expect(await look(true)).toEqual(['check'])
  })
})
