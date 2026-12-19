import { useEffect } from 'react'
import { Tooltip } from 'radix-ui'
import { useEditor } from '@renderer/store/editorStore'
import { EditorLayout } from '@renderer/components/layout/EditorLayout'
import { WelcomeScreen } from '@renderer/components/welcome/WelcomeScreen'
import { TaskList } from '@renderer/components/ui/TaskList'
import { Toaster } from '@renderer/components/ui/Toaster'
import { RecorderPanel } from '@renderer/components/audio/RecorderPanel'
import { Dialogs } from '@renderer/components/dialogs/Dialogs'
import { startTransport } from '@renderer/lib/playback/transport'
import { useShortcuts } from '@renderer/hooks/useShortcuts'
import { useMediaEvents } from '@renderer/hooks/useMediaEvents'
import { Confirm } from '@renderer/components/ui/Confirm'
import { ErrorBoundary } from '@renderer/components/ui/ErrorBoundary'
import { startProjects } from '@renderer/features/project'
import { startUpdates } from '@renderer/features/updates'
import { applyTheme, usePrefs } from '@renderer/lib/prefs'

export function App() {
  const screen = useEditor((s) => s.screen)
  const layoutNonce = useEditor((s) => s.layoutNonce)
  useEffect(() => startTransport(), [])
  const language = usePrefs((s) => s.language)
  const theme = usePrefs((s) => s.theme)
  useEffect(() => startProjects(), [])
  useEffect(() => startUpdates(), [])
  useEffect(() => applyTheme(), [theme])
  useEffect(() => {
    document.documentElement.lang = language
  }, [language])
  useShortcuts()
  useMediaEvents()

  return (
    // Texts are translated while components draw, so a new language draws everything again.
    <Tooltip.Provider key={language} delayDuration={450} skipDelayDuration={150}>
      <ErrorBoundary>
        {/* Remounting on layoutNonce re-reads (now cleared) persisted panel sizes. */}
        {screen === 'welcome' ? <WelcomeScreen /> : <EditorLayout key={layoutNonce} />}
        <RecorderPanel />
        <TaskList />
        <Dialogs />
      </ErrorBoundary>
      <Confirm />
      <Toaster />
    </Tooltip.Provider>
  )
}
