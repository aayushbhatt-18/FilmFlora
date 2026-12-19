import { Component, type ErrorInfo, type ReactNode } from 'react'
import { autosaveNow } from '@renderer/features/project'
import { useEditor } from '@renderer/store/editorStore'
import { Button } from './primitives'

/** Keeps one broken panel from taking the whole window (and the unsaved work) with it. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }

  static getDerivedStateFromError(error: Error) {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    void window.filmflora?.app.logError('interface', `${error.stack ?? error.message}${info.componentStack ?? ''}`)
    void autosaveNow()
  }

  private retry = () => {
    // The usual suspects are what is open or selected, so start without them.
    useEditor.setState({ dialog: null, selectedClipIds: [], playerTool: null, cropClipId: null, editingTextId: null, matteId: null })
    this.setState({ error: null })
  }

  render(): ReactNode {
    if (!this.state.error) return this.props.children
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 bg-app px-10 text-center">
        <div className="text-[16px] font-semibold">Something went wrong</div>
        <p className="max-w-[460px] text-[12px] leading-relaxed text-fg-muted">Your work is still here and a recovery copy was saved. Go back to the editor, and if this happens again, undo your last change.</p>
        <code className="max-w-[560px] select-text break-words rounded bg-panel px-3 py-2 text-[11px] text-fg-dim">{this.state.error.message}</code>
        <div className="mt-2 flex gap-2">
          <Button onClick={() => void window.filmflora.app.showLogs()}>Show Error Log</Button>
          <Button variant="primary" onClick={this.retry}>
            Back to the Editor
          </Button>
        </div>
      </div>
    )
  }
}
