import { useEffect, useState } from 'react'
import { Dialog } from 'radix-ui'
import { FileWarning } from 'lucide-react'
import type { AppInfo } from '@shared/ipc'
import type { ImportFailureCode } from '@shared/media'
import { useEditor } from '@renderer/store/editorStore'
import { Button } from '@renderer/components/ui/primitives'
import { Logo } from '@renderer/components/ui/Logo'
import { CaptionsDialog, HighlightDialog, ReframeDialog, ScenesDialog, SpeechDialog } from './AiDialogs'
import { BeatsDialog, SilenceDialog } from './AudioDialogs'
import { ExportDialog, RenderedDialog } from './ExportDialog'
import { PreferencesDialog } from './PreferencesDialog'
import { RelinkDialog } from './RelinkDialog'
import { Shell } from './Shell'
import { ShortcutsDialog } from './ShortcutsDialog'
import { SplitScreenDialog } from './SplitScreenDialog'

// ------------------------------------------------------------------ Import report

const FAILURE_TITLES: Record<ImportFailureCode, string> = {
  unsupported: 'Not a supported format',
  'not-found': 'File not found',
  permission: 'Permission denied',
  unreadable: "Can't read this file",
  empty: 'Empty file'
}

function ImportReportDialog() {
  const failures = useEditor((s) => s.importFailures)
  const close = useEditor((s) => s.closeDialog)
  return (
    <Shell
      title={`${failures.length} ${failures.length === 1 ? 'file' : 'files'} couldn't be imported`}
      width={560}
      footer={
        <Button variant="primary" className="ml-auto" onClick={close}>
          OK
        </Button>
      }
    >
      <ul className="flex flex-col divide-y divide-line-soft">
        {failures.map((f) => (
          <li key={f.path} className="flex gap-3 px-4 py-2.5">
            <FileWarning size={18} className="mt-0.5 shrink-0 text-warn" />
            <div className="min-w-0">
              <div className="truncate text-[12px] font-medium text-fg" title={f.path}>
                {f.name}
              </div>
              <div className="text-[11px] font-medium text-fg-muted">{FAILURE_TITLES[f.code]}</div>
              <div className="mt-0.5 break-words text-[11px] text-fg-dim">{f.reason}</div>
            </div>
          </li>
        ))}
      </ul>
      <p className="border-t border-line-soft px-4 py-2.5 text-[11px] text-fg-dim">
        FilmFlora imports MP4, MOV, MKV, AVI, WEBM, MP3, WAV, AAC, M4A, FLAC, OGG, PNG, JPG, GIF, SVG, WEBP and BMP. The other files in this import were added.
      </p>
    </Shell>
  )
}

// ------------------------------------------------------------------ About

function AboutDialog() {
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => {
    window.filmflora.getAppInfo().then(setInfo, () => setInfo(null))
  }, [])
  return (
    <Shell title="About FilmFlora" width={420}>
      <div className="flex flex-col items-center gap-2 px-6 py-7 text-center">
        <Logo size={56} />
        <div className="text-[18px] font-semibold">FilmFlora</div>
        <div className="text-[12px] text-fg-muted">Version {info?.version ?? '—'}</div>
        <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-left text-[11px] text-fg-dim">
          <span>Platform</span>
          <span className="text-fg-muted">{info?.platform ?? '—'}</span>
          <span>Electron</span>
          <span className="text-fg-muted">{info?.electron ?? '—'}</span>
          <span>Chromium</span>
          <span className="text-fg-muted">{info?.chrome ?? '—'}</span>
          <span>Node.js</span>
          <span className="text-fg-muted">{info?.node ?? '—'}</span>
        </div>
      </div>
    </Shell>
  )
}

export function Dialogs() {
  const dialog = useEditor((s) => s.dialog)
  const close = useEditor((s) => s.closeDialog)
  return (
    <Dialog.Root open={dialog !== null} onOpenChange={(o) => !o && close()}>
      {dialog === 'split' && <SplitScreenDialog />}
      {dialog === 'silence' && <SilenceDialog />}
      {dialog === 'rendered' && <RenderedDialog />}
      {dialog === 'captions' && <CaptionsDialog />}
      {dialog === 'scenes' && <ScenesDialog />}
      {dialog === 'highlight' && <HighlightDialog />}
      {dialog === 'reframe' && <ReframeDialog />}
      {dialog === 'speech' && <SpeechDialog />}
      {dialog === 'beats' && <BeatsDialog />}
      {dialog === 'export' && <ExportDialog />}
      {dialog === 'preferences' && <PreferencesDialog />}
      {dialog === 'shortcuts' && <ShortcutsDialog />}
      {dialog === 'about' && <AboutDialog />}
      {dialog === 'relink' && <RelinkDialog />}
      {dialog === 'import-report' && <ImportReportDialog />}
    </Dialog.Root>
  )
}
