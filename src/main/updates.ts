import { BrowserWindow } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateState } from '@shared/ipc'
import { logError } from './log'
import { closeForUpdate } from './window'

/**
 * New versions of the app, from the project's GitHub releases. Nothing is
 * downloaded or installed until the user presses Update. Files are checked
 * against the SHA-512 sums published with the release.
 */

let state: UpdateState = { status: 'idle' }

function show(next: UpdateState): UpdateState {
  state = next
  for (const w of BrowserWindow.getAllWindows()) if (!w.isDestroyed()) w.webContents.send('update:state', state)
  return state
}

/** A reason people can act on; the details go to the log. */
function reason(err: unknown): string {
  const text = String((err as Error)?.message ?? err)
  if (/net::|ENOTFOUND|ECONN|ETIMEDOUT|EAI_AGAIN/i.test(text)) return 'The update server could not be reached. Check your internet connection'
  if (/\b404\b|latest[\w-]*\.yml|No published versions/i.test(text)) return 'No published version was found'
  if (/sha512|checksum/i.test(text)) return 'The downloaded file was damaged, so it was not installed'
  if (/ENOSPC/i.test(text)) return 'There is not enough free space'
  return 'The details are in the error log (Help → Open Logs Folder)'
}

let ready = false
function setUp(): void {
  if (ready) return
  ready = true
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = false
  autoUpdater.logger = null
  // The library would send a permanent random id with every check.
  autoUpdater.requestHeaders = { 'x-user-staging-id': '' }
  autoUpdater.on('download-progress', (p) => show({ ...state, status: 'downloading', progress: p.percent / 100 }))
  // Failures also reject the calls below; without a listener they would count as crashes.
  autoUpdater.on('error', (err) => logError('update', err))
}

export const updateState = (): UpdateState => state

/** Looks for a newer version. Leaves an update that is already under way alone. */
export async function checkForUpdate(): Promise<UpdateState> {
  if (!autoUpdater.isUpdaterActive()) return show({ status: 'unsupported' })
  if (state.status === 'checking' || state.status === 'downloading' || state.status === 'ready') return state
  setUp()
  show({ status: 'checking' })
  try {
    const r = await autoUpdater.checkForUpdates()
    return show(r?.isUpdateAvailable ? { status: 'available', version: r.updateInfo.version } : { status: 'current' })
  } catch (err) {
    return show({ status: 'idle', error: reason(err) })
  }
}

export async function downloadUpdate(): Promise<UpdateState> {
  if (state.status !== 'available') return state
  const { version } = state
  show({ status: 'downloading', version, progress: 0 })
  try {
    await autoUpdater.downloadUpdate()
    return show({ status: 'ready', version })
  } catch (err) {
    return show({ status: 'available', version, error: reason(err) })
  }
}

/** Closes the app (which asks about unsaved work and running exports), installs the update and starts the new version. */
export function installUpdate(): void {
  if (state.status !== 'ready') return
  closeForUpdate(() => {
    let failed = false
    const onError = () => (failed = true)
    autoUpdater.once('error', onError)
    autoUpdater.quitAndInstall(true, true)
    autoUpdater.off('error', onError)
    if (failed) show({ ...state, error: 'The installer could not be started' })
    return !failed
  })
}
