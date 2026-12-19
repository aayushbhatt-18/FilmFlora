import { app, BrowserWindow, nativeTheme } from 'electron'
import { registerIpcHandlers } from './ipc'
import { stopExports } from './export'
import { logError } from './log'
import { initMedia } from './media'
import { setupPermissions } from './recording'
import { registerMediaScheme } from './media/protocol'
import { createMainWindow, openFromDesktop, projectFromArgs, setupMenu } from './window'

process.on('uncaughtException', (err) => logError('main', err))
process.on('unhandledRejection', (err) => logError('main', err))

// A second start (or double-clicking a project) goes to the window that is already open:
// two copies would overwrite each other's autosave.
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.setAppUserModelId('app.filmflora.editor')
  nativeTheme.themeSource = 'dark'
  // Custom schemes must be declared before the app is ready.
  registerMediaScheme()
  setupMenu()

  app.on('second-instance', (_event, argv) => openFromDesktop(projectFromArgs(argv)))
  app.on('open-file', (event, path) => {
    event.preventDefault()
    openFromDesktop(path)
  })
  openFromDesktop(projectFromArgs(process.argv))

  void app.whenReady().then(() => {
    initMedia()
    registerIpcHandlers()
    setupPermissions()
    createMainWindow()
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  })

  app.on('will-quit', stopExports)
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })
}
