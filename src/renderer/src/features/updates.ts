import { create } from 'zustand'
import type { UpdateState } from '@shared/ipc'
import { ask } from '@renderer/components/ui/Confirm'
import { prefs } from '@renderer/lib/prefs'
import { useEditor } from '@renderer/store/editorStore'

/** The Update button: finds, downloads and installs new versions. */

export const useUpdate = create<UpdateState>()(() => ({ status: 'idle' }))
const set = (s: UpdateState) => useUpdate.setState(s, true)
const toast = (text: string, kind: 'info' | 'warning' | 'success') => useEditor.getState().pushToast(text, kind)

const FIRST_CHECK = 5_000
const CHECK_EVERY = 6 * 3_600_000

/** Follows the updater and looks for new versions now and then, unless that is turned off. */
export function startUpdates(): () => void {
  const api = window.filmflora.update
  void api.state().then(set)
  const off = api.onState(set)
  const look = () => void (prefs().updateChecks && api.check().catch(() => undefined))
  const first = window.setTimeout(look, FIRST_CHECK)
  const timer = window.setInterval(look, CHECK_EVERY)
  return () => {
    off()
    window.clearTimeout(first)
    window.clearInterval(timer)
  }
}

/** Asked for by the user, so it always answers. */
export async function checkNow(): Promise<void> {
  const s = await window.filmflora.update.check()
  if (s.error) toast(`Could not check for updates. ${s.error}.`, 'warning')
  else if (s.status === 'unsupported') toast('This copy of FilmFlora can’t update itself. Updates work in the installed app.', 'info')
  else if (s.status === 'current') toast('FilmFlora is up to date.', 'success')
  else if (s.status === 'available') toast(`Version ${s.version} is available. Press Update at the top of the window to install it.`, 'info')
}

/** The Update button: downloads the new version, then installs it and starts the app again. */
export async function update(): Promise<void> {
  const api = window.filmflora.update
  let s = await api.state()
  if (s.status === 'available') s = await api.download()
  if (s.error) return toast(`The update could not be installed. ${s.error}.`, 'warning')
  if (s.status !== 'ready') return
  // The download may have taken a while: don't close the app in the middle of something.
  if (useEditor.getState().screen === 'editor') {
    const a = await ask({
      title: `Update to version ${s.version} now?`,
      body: 'FilmFlora closes, installs the update and opens again. If you have unsaved changes, you can save them first.',
      choices: [
        { id: 'later', label: 'Later' },
        { id: 'now', label: 'Restart and Update' }
      ]
    })
    if (a !== 'now') return
  }
  await api.install()
}
