import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { launchApp } from '../helpers/app'
import { makeTempDir, removeDir } from '../helpers/fixtures'

/** Phase 6: every preset shader compiles on the real GPU path, and transitions start and end clean. */
let app: ElectronApplication
let page: Page
let dir: string
beforeAll(async () => {
  dir = await makeTempDir('filmflora-fx-')
  ;({ app, page } = await launchApp(dir))
})
afterAll(async () => {
  await app?.close()
  await removeDir(dir)
})

describe('presets', () => {
  it('compile, and transitions show A at 0 and B at 1', async () => {
    await page.waitForFunction(() => !!window.__filmfloraPreview)
    expect(await page.evaluate(() => window.__filmfloraPreview!.checkPresets())).toEqual([])
  })
})
