import { app, BrowserWindow, dialog, Menu, screen, session, shell } from 'electron'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { CloseAnswer } from '@shared/ipc'
import { isProjectPath } from '@shared/projectFile'
import { logError } from './log'
import { changeSettings, settings } from './settings'

/** The main window: its place on screen, the question before closing, and what happens when its page fails. */

const APP_BG = '#1E1F22'
const OVERLAY_HEIGHT = 40
/** A page that doesn't react to a close request within this time is treated as hung. */
const CLOSE_TIMEOUT = 4000

let win: BrowserWindow | null = null
let quitting = false
/** Start again once closed; dropped when the user decides to stay. */
let restarting = false
/** Starts installing an update once the window may close. False: it failed, and the app stays open. */
let install: (() => boolean) | null = null
let closeTimer: NodeJS.Timeout | null = null
let startupProject: string | null = null

// ------------------------------------------------------------ projects opened from the desktop

export function projectFromArgs(args: readonly string[]): string | null {
  const a = args.slice(1).find((x) => !x.startsWith('-') && isProjectPath(x))
  return a && existsSync(a) ? resolve(a) : null
}
export function openFromDesktop(path: string | null): void {
  if (!win) {
    startupProject = path ?? startupProject
    return
  }
  if (win.isMinimized()) win.restore()
  win.focus()
  if (path) win.webContents.send('app:open-project', path)
}
/** The project the app was started with; given out once. */
export function takeStartupProject(): string | null {
  const p = startupProject
  startupProject = null
  return p
}

// ------------------------------------------------------------ closing

function finishClose(): void {
  const run = install
  install = null
  // The installer waits for the app to end.
  if (run && !run()) return
  if (restarting) app.relaunch()
  win?.destroy()
  if (quitting) app.quit()
}

function stay(): void {
  quitting = restarting = false
  install = null
}

export function closeAnswer(answer: CloseAnswer): void {
  if (closeTimer) clearTimeout(closeTimer)
  closeTimer = null
  if (answer === 'close') finishClose()
  if (answer === 'stay') stay()
}

function requestClose(): void {
  if (!win || closeTimer) return
  if (win.webContents.isCrashed()) return finishClose()
  win.webContents.send('app:close-request', null)
  closeTimer = setTimeout(() => {
    closeTimer = null
    if (!win) return
    const choice = dialog.showMessageBoxSync(win, { type: 'warning', message: 'FilmFlora is not responding', detail: 'Wait for it to finish what it is doing, or close it. Your work up to the last autosave can be restored at the next start.', buttons: ['Wait', 'Close Anyway'], defaultId: 0, cancelId: 0 })
    if (choice === 1) finishClose()
    else stay()
  }, CLOSE_TIMEOUT)
}

export function restart(): void {
  restarting = true
  quitting = true
  win?.close()
}

/** Closes the window as usual, then installs. */
export function closeForUpdate(run: () => boolean): void {
  install = run
  win?.close()
}

// ------------------------------------------------------------ window

export function setWindowColor(target: BrowserWindow | null, background: unknown): void {
  if (!target || typeof background !== 'string' || !/^#[0-9a-f]{6}$/i.test(background)) return
  target.setBackgroundColor(background)
  if (process.platform !== 'darwin') target.setTitleBarOverlay({ color: background, symbolColor: '#C9CBD1', height: OVERLAY_HEIGHT })
}

/** Saved size and place, as long as that part of the desktop still exists. */
function savedBounds(): Partial<Electron.Rectangle> {
  const w = settings().window
  if (!w || !(w.width >= 600) || !(w.height >= 400)) return {}
  const { x, y, width, height } = w
  const visible = x !== undefined && y !== undefined && screen.getAllDisplays().some((d) => x + width > d.workArea.x + 100 && x < d.workArea.x + d.workArea.width - 100 && y >= d.workArea.y - 10 && y < d.workArea.y + d.workArea.height - 100)
  return visible ? { x, y, width, height } : { width, height }
}

/**
 * Electron's standard menu has Reload and Close shortcuts that would throw
 * away unsaved work, so it is replaced: nothing on Windows and Linux (the app
 * draws its own menus), only the system items on macOS.
 */
export function setupMenu(): void {
  if (process.platform !== 'darwin') return Menu.setApplicationMenu(null)
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { label: 'Edit', submenu: [{ role: 'cut' }, { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' }] },
      { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'togglefullscreen' }] }
    ])
  )
}

export function createMainWindow(): BrowserWindow {
  const isMac = process.platform === 'darwin'
  const w = new BrowserWindow({
    width: 1600,
    height: 960,
    ...savedBounds(),
    minWidth: 1100,
    minHeight: 680,
    show: false,
    title: 'FilmFlora',
    backgroundColor: APP_BG,
    // The renderer draws its own top bar (menus, project name, export).
    // macOS keeps its traffic lights; Windows/Linux get native caption buttons via the overlay.
    titleBarStyle: 'hidden',
    ...(isMac ? { trafficLightPosition: { x: 14, y: 13 } } : { titleBarOverlay: { color: APP_BG, symbolColor: '#C9CBD1', height: OVERLAY_HEIGHT } }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      // The preview plays audio through Web Audio without a click first (e.g. Space to play).
      autoplayPolicy: 'no-user-gesture-required',
      // Keep playback smooth when the window is behind another one.
      backgroundThrottling: false
    }
  })
  win = w
  if (settings().window?.maximized) w.maximize()
  w.once('ready-to-show', () => w.show())

  w.on('close', (event) => {
    const b = w.getNormalBounds()
    changeSettings({ window: { ...b, maximized: w.isMaximized() } })
    event.preventDefault()
    requestClose()
  })
  w.on('closed', () => {
    // Preferences live in the page's storage, which is otherwise written with a delay.
    session.defaultSession.flushStorageData()
    win = null
    if (closeTimer) clearTimeout(closeTimer)
    closeTimer = null
  })

  // Never open new Electron windows from content; send https links to the system browser.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // Block navigation away from the app shell.
  w.webContents.on('will-navigate', (event, url) => {
    if (url !== w.webContents.getURL()) event.preventDefault()
  })
  // No developer tools or reloading by keyboard in the finished app.
  w.webContents.on('before-input-event', (event, input) => {
    const mod = input.control || input.meta
    const key = input.key.toLowerCase()
    if (key === 'f5' || (mod && key === 'r')) event.preventDefault()
    if (input.type === 'keyDown' && !app.isPackaged && (key === 'f12' || (mod && input.shift && key === 'i'))) w.webContents.toggleDevTools()
  })

  const load = () => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    const loading = !app.isPackaged && devUrl ? w.loadURL(devUrl) : w.loadFile(join(__dirname, '../renderer/index.html'))
    loading.catch((err) => {
      if (w.isDestroyed()) return
      logError('load', err)
      const choice = dialog.showMessageBoxSync(w, { type: 'error', message: 'FilmFlora could not start its window', detail: `${(err as Error).message}\n\nIf this keeps happening, reinstall FilmFlora.`, buttons: ['Try Again', 'Quit'], defaultId: 0, cancelId: 1 })
      if (choice === 0) load()
      else w.destroy()
    })
  }
  w.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || w.isDestroyed()) return
    logError('renderer', `${details.reason} (${details.exitCode})`)
    const choice = dialog.showMessageBoxSync(w, { type: 'error', message: 'Something went wrong and the editor had to stop', detail: 'Your project was saved automatically. Reopen the editor to restore it.', buttons: ['Reopen', 'Quit'], defaultId: 0, cancelId: 1 })
    if (choice === 0) load()
    else w.destroy()
  })
  w.on('unresponsive', () => logError('renderer', 'The window stopped responding'))
  load()
  return w
}

app.on('before-quit', () => {
  quitting = true
})
