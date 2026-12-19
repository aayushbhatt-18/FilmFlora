import { useEffect, useState } from 'react'
import { modelBytes, MODELS } from '@shared/ai'
import type { CacheInfo, FfmpegInfo, ProxyPolicy } from '@shared/media'
import { checkNow } from '@renderer/features/updates'
import { ask } from '@renderer/components/ui/Confirm'
import { formatMB, ModelDownload } from '@renderer/components/ui/ModelGate'
import { Button, FieldRow, SelectField, Slider, Switch, TabStrip } from '@renderer/components/ui/primitives'
import { leaveProject } from '@renderer/features/project'
import { removeModel, useModels } from '@renderer/features/models'
import { ipcMessage } from '@renderer/features/tasks'
import { formatBytes } from '@renderer/lib/media'
import { LANGUAGES, setPrefs, THEMES, usePrefs, type Language, type Theme } from '@renderer/lib/prefs'
import { useEditor } from '@renderer/store/editorStore'
import { Shell } from './Shell'

const PROXY_LABELS: Record<Exclude<ProxyPolicy, 'off'>, string> = {
  'above-720p': 'Above 720p',
  'above-1080p': 'Above 1080p',
  'above-4k': 'Above 4K'
}
const PROXY_LEVELS = Object.keys(PROXY_LABELS) as Exclude<ProxyPolicy, 'off'>[]

/** Every AI model with its size: download the ones you want, remove the ones you don't. */
function ModelList() {
  const installed = useModels((s) => s.installed)
  return (
    <ul className="flex flex-col">
      {MODELS.map((m) => (
        <li key={m.id} data-testid={`model-row-${m.id}`} className="flex items-center gap-4 border-b border-line-soft px-4 py-2 last:border-0">
          <div className="min-w-0 flex-1">
            <div className="text-[12px] text-fg">{m.name}</div>
            <div className="truncate text-[11px] text-fg-dim">
              {m.about} {m.source} · {m.license}
            </div>
          </div>
          <div className="flex w-[240px] shrink-0 items-center justify-end gap-2">
            {installed?.[m.id] ? (
              <>
                <span className="text-[11px] text-fg-muted">{formatMB(modelBytes(m))} used</span>
                <Button onClick={() => void removeModel(m.id)}>Remove</Button>
              </>
            ) : (
              <ModelDownload id={m.id} />
            )}
          </div>
        </li>
      ))}
    </ul>
  )
}

function General() {
  const { language, theme, autosaveMinutes, updateChecks } = usePrefs()
  return (
    <>
      <FieldRow label="Language">
        <SelectField value={language} options={Object.keys(LANGUAGES) as Language[]} format={(l) => LANGUAGES[l]} onChange={(l) => setPrefs({ language: l })} className="w-[200px]" />
      </FieldRow>
      <FieldRow label="Theme">
        <SelectField value={theme} options={Object.keys(THEMES) as Theme[]} format={(t) => THEMES[t]} onChange={(t) => setPrefs({ theme: t })} className="w-[200px]" />
      </FieldRow>
      <FieldRow label="Autosave">
        <Slider value={Math.round(autosaveMinutes)} min={1} max={15} step={1} onChange={(m) => setPrefs({ autosaveMinutes: m })} label="Autosave interval" className="max-w-[220px]" />
        <span className="text-[12px] tabular-nums text-fg-muted">{Math.round(autosaveMinutes) === 1 ? 'every minute' : `every ${Math.round(autosaveMinutes)} minutes`}</span>
      </FieldRow>
      <p className="px-3 pt-1 text-[11px] leading-relaxed text-fg-dim">
        Autosave keeps a separate recovery copy of unsaved work. Your project file only changes when you save it. FilmFlora sends nothing about you or your projects; errors are only written to a log on this computer.
      </p>
      <FieldRow label="Updates">
        <Switch checked={updateChecks} onChange={(on) => setPrefs({ updateChecks: on })} label="Look for new versions automatically" />
        <span className="text-[12px] text-fg-muted">Look for new versions on GitHub automatically</span>
        <Button className="ml-auto" onClick={() => void checkNow()}>
          Check Now
        </Button>
      </FieldRow>
      <FieldRow label="Error Log">
        <Button onClick={() => void window.filmflora.app.showLogs()}>Show in Folder</Button>
      </FieldRow>
    </>
  )
}

function Cache() {
  const [info, setInfo] = useState<CacheInfo | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    window.filmflora.cache.info().then(setInfo, () => undefined)
  }, [])
  const run = async (work: () => Promise<CacheInfo>) => {
    setBusy(true)
    try {
      setInfo(await work())
    } catch (err) {
      useEditor.getState().pushToast(`${ipcMessage(err)}.`, 'warning')
    } finally {
      setBusy(false)
    }
  }
  const restart = async () => {
    if (await leaveProject()) await window.filmflora.app.restart()
  }
  const clear = async () => {
    const a = await ask({
      title: 'Clear the cache?',
      body: 'Thumbnails, waveforms, proxies and other working files of projects that are not open are deleted. They are made again when needed. Your media and projects are not touched.',
      choices: [
        { id: 'no', label: 'Cancel' },
        { id: 'yes', label: 'Clear Cache' }
      ]
    })
    if (a === 'yes') await run(() => window.filmflora.cache.clear())
  }
  return (
    <>
      <FieldRow label="Cache Location">
        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-fg-muted" title={info?.next}>
          {info?.next ?? '…'}
        </span>
        <Button disabled={busy} onClick={() => void run(() => window.filmflora.cache.choose(false))}>
          Change…
        </Button>
        <Button variant="ghost" disabled={busy} onClick={() => void run(() => window.filmflora.cache.choose(true))}>
          Reset
        </Button>
      </FieldRow>
      {info && info.next !== info.path && (
        <div className="mx-3 my-1 flex items-center gap-2 rounded border border-warn/30 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">
          The new location is used after a restart.
          <Button className="ml-auto" onClick={() => void restart()}>
            Restart Now
          </Button>
        </div>
      )}
      <FieldRow label="Cache Size">
        <span className="text-[12px] tabular-nums text-fg-muted">{info ? (info.bytes ? formatBytes(info.bytes) : 'Empty') : '…'}</span>
        <Button className="ml-auto" disabled={busy || !info?.bytes} onClick={() => void clear()}>
          Clear Cache
        </Button>
      </FieldRow>
    </>
  )
}

function Performance() {
  const proxyPolicy = useEditor((s) => s.proxyPolicy)
  const setProxyPolicy = useEditor((s) => s.setProxyPolicy)
  const useProxies = useEditor((s) => s.useProxies)
  const setUseProxies = useEditor((s) => s.setUseProxies)
  const gpuPreview = useEditor((s) => s.gpuPreview)
  const setGpuPreview = useEditor((s) => s.setGpuPreview)
  const [level, setLevel] = useState<Exclude<ProxyPolicy, 'off'>>(proxyPolicy === 'off' ? 'above-1080p' : proxyPolicy)
  const [ffmpeg, setFfmpeg] = useState<FfmpegInfo | null>(null)
  useEffect(() => {
    window.filmflora.media.ffmpegInfo().then(setFfmpeg, () => undefined)
  }, [])
  const renderer = document.querySelector('canvas[data-renderer]')?.getAttribute('data-renderer')
  return (
    <>
      <FieldRow label="GPU Acceleration">
        <Switch checked={gpuPreview} onChange={setGpuPreview} label="Use the GPU (WebGL2) for the preview" />
        <span className="text-[11px] text-fg-dim">
          {gpuPreview ? 'Preview renders on the GPU.' : 'Preview renders on the CPU at reduced quality.'}
          {renderer && ` Now using: ${renderer === 'webgl2' ? 'WebGL2 (GPU)' : 'Canvas 2D (CPU)'}`}
        </span>
      </FieldRow>
      <FieldRow label="Auto Proxies">
        <Switch checked={proxyPolicy !== 'off'} onChange={(on) => setProxyPolicy(on ? level : 'off')} label="Create proxies automatically on import" />
        <SelectField
          value={level}
          options={PROXY_LEVELS}
          format={(p) => PROXY_LABELS[p]}
          onChange={(p) => {
            setLevel(p)
            if (proxyPolicy !== 'off') setProxyPolicy(p)
          }}
          className="w-[160px]"
        />
      </FieldRow>
      <FieldRow label="Preview Proxies">
        <Switch checked={useProxies} onChange={setUseProxies} label="Use proxies for preview when available" />
        <span className="text-[11px] text-fg-dim">Export always uses the original files.</span>
      </FieldRow>
      <p className="px-3 pb-2 text-[11px] leading-relaxed text-fg-dim">
        Video above the threshold, or above 60 Mbps, gets a 1280px H.264 copy for smooth editing. Right-click any clip in the Media tab to create or delete a proxy by hand.
      </p>
      <Cache />
      <FieldRow label="FFmpeg">
        <span className="truncate font-mono text-[11px] text-fg-muted">{ffmpeg ? (ffmpeg.ffmpeg.ok ? `${ffmpeg.ffmpeg.version} · ffprobe ${ffmpeg.ffprobe.version}` : `Not working: ${ffmpeg.ffmpeg.error}`) : 'Checking…'}</span>
      </FieldRow>
    </>
  )
}

function Editing() {
  const { stillSeconds, transitionSeconds } = usePrefs()
  return (
    <>
      <FieldRow label="Image Duration">
        <Slider value={stillSeconds} min={1} max={30} step={1} onChange={(v) => setPrefs({ stillSeconds: v })} label="Default image duration" className="max-w-[220px]" />
        <span className="text-[12px] tabular-nums text-fg-muted">{stillSeconds}s</span>
      </FieldRow>
      <FieldRow label="Transition">
        <Slider value={transitionSeconds} min={0.2} max={5} step={0.1} onChange={(v) => setPrefs({ transitionSeconds: v })} label="Default transition duration" className="max-w-[220px]" />
        <span className="text-[12px] tabular-nums text-fg-muted">{transitionSeconds.toFixed(1)}s</span>
      </FieldRow>
      <p className="px-3 pt-1 text-[11px] text-fg-dim">Used for pictures and transitions you add from now on.</p>
    </>
  )
}

export function PreferencesDialog() {
  const [tab, setTab] = useState<'general' | 'performance' | 'editing' | 'models'>('general')
  const resetLayout = useEditor((s) => s.resetLayout)
  const close = useEditor((s) => s.closeDialog)
  const openDialog = useEditor((s) => s.openDialog)
  return (
    <Shell
      title="Preferences"
      footer={
        <>
          <Button variant="ghost" onClick={resetLayout}>
            Reset Panel Layout
          </Button>
          <Button variant="ghost" onClick={() => openDialog('shortcuts')}>
            Keyboard Shortcuts
          </Button>
          <Button variant="primary" className="ml-auto" onClick={close}>
            Done
          </Button>
        </>
      }
    >
      <TabStrip
        tabs={[
          { id: 'general', label: 'General' },
          { id: 'performance', label: 'Performance' },
          { id: 'editing', label: 'Editing' },
          { id: 'models', label: 'AI Models' }
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="py-3">
        {tab === 'general' && <General />}
        {tab === 'performance' && <Performance />}
        {tab === 'editing' && <Editing />}
        {tab === 'models' && <ModelList />}
      </div>
    </Shell>
  )
}
