import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright'

/** Launches the built app (`out/`) with an isolated user-data folder. FILMFLORA_TEST_ARGS adds switches, e.g. --disable-gpu. */
export async function launchApp(userData: string, args: string[] = []): Promise<{ app: ElectronApplication; page: Page }> {
  await mkdir(userData, { recursive: true })
  const root = resolve(import.meta.dirname, '../..')
  const app = await electron.launch({ args: [root, ...(process.env.FILMFLORA_TEST_ARGS ?? '').split(' ').filter(Boolean), `--user-data-dir=${userData}`, ...args], cwd: root, env: { ...process.env, ELECTRON_RENDERER_URL: '' } })
  const page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  // FILMFLORA_TEST_WINDOW=1100x768 tries a small screen.
  const size = process.env.FILMFLORA_TEST_WINDOW?.split('x').map(Number)
  if (size) await app.evaluate(({ BrowserWindow }, [w, h]) => BrowserWindow.getAllWindows()[0].setSize(w, h), size)
  // FILMFLORA_TEST_SLOW=6 tries a processor six times slower.
  const rate = Number(process.env.FILMFLORA_TEST_SLOW)
  if (rate > 1) await (await page.context().newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate })
  // Closing the window asks about unsaved work; tests that are done just end the app.
  const close = app.close.bind(app)
  app.close = async () => {
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach((w) => w.destroy())).catch(() => undefined)
    await close().catch(() => undefined)
  }
  return { app, page }
}

export type Graphics = 'card' | 'virtual' | 'none'
/** The reason shown for tests that are skipped without a graphics card. */
export const NO_CARD = 'no graphics card: playback and export are not tested here'

/**
 * What the page draws with. GitHub's Linux and Windows machines have no graphics
 * card and draw about one frame a second, so playback and export can't be judged
 * there; its Macs have a virtual one, which gets slightly wider limits. A real
 * card gets the strict limits, so run these tests on one before a release.
 */
export async function graphics(page: Page): Promise<Graphics> {
  const name = await page.evaluate(() => {
    const gl = document.createElement('canvas').getContext('webgl2')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    return gl ? String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) : 'none'
  })
  const kind = /^none$|swiftshader|llvmpipe|softpipe|software|basic render/i.test(name) ? 'none' : /paravirtual/i.test(name) ? 'virtual' : 'card'
  if (kind !== 'card') console.log(`Graphics: ${kind} (${name})`)
  return kind
}

/** Makes the next native "open" dialogs return these paths (the only part of import that is stubbed). */
export async function stubOpenDialog(app: ElectronApplication, paths: string[]): Promise<void> {
  await app.evaluate(({ dialog }, p) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: p })) as typeof dialog.showOpenDialog
  }, paths)
}

export async function screenshot(page: Page, name: string): Promise<void> {
  const dir = process.env.E2E_SCREENSHOTS
  if (dir) await page.screenshot({ path: join(dir, `${name}.png`) })
}

/** Distinct colours (4 bits per channel) in RGBA bytes, sampling every `step`-th pixel. */
export function colourCount(rgba: ArrayLike<number>, step = 7): number {
  const seen = new Set<number>()
  for (let i = 0; i < rgba.length; i += 4 * step) seen.add((rgba[i] >> 4) * 256 + (rgba[i + 1] >> 4) * 16 + (rgba[i + 2] >> 4))
  return seen.size
}

/**
 * RGBA pixels of what the preview canvas actually shows on screen (a real
 * screenshot, decoded in the page), so WebGL output is checked as presented.
 */
export async function screenPixels(page: Page): Promise<{ width: number; height: number; data: number[] }> {
  const png = await page.locator('canvas[data-renderer]').screenshot()
  return page.evaluate(async (b64) => {
    const img = new Image()
    img.src = `data:image/png;base64,${b64}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')!
    ctx.drawImage(img, 0, 0)
    return { width: c.width, height: c.height, data: Array.from(ctx.getImageData(0, 0, c.width, c.height).data) }
  }, png.toString('base64'))
}

export async function until(fn: () => Promise<boolean>, timeout = 30_000): Promise<void> {
  const end = Date.now() + timeout
  while (!(await fn())) {
    if (Date.now() > end) throw new Error('Timed out waiting for the app')
    await new Promise((r) => setTimeout(r, 50))
  }
}
