import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './styles.css'

const report = (what: string, err: unknown) => void window.filmflora?.app.logError(what, err instanceof Error ? (err.stack ?? err.message) : String(err))
window.addEventListener('error', (e) => report('interface', e.error ?? e.message))
window.addEventListener('unhandledrejection', (e) => report('promise', e.reason))

const start = () =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>
  )
// Canvas text doesn't wait for fonts by itself, and cards are drawn only once.
void Promise.all([document.fonts.load('400 16px Inter'), document.fonts.load('400 16px "JetBrains Mono"')]).then(start, start)
