import { useEffect, useState } from 'react'
import { CircleAlert, CircleCheck, Clock3, Film, FolderOpen, ListVideo, MonitorSmartphone, Play, RotateCcw, Share2, X } from 'lucide-react'
import {
  CODEC_LABELS,
  DEFAULT_EXPORT,
  EXPORT_FORMATS,
  EXPORT_FPS,
  EXPORT_HEIGHTS,
  EXPORT_PRESETS,
  estimateBytes,
  exportSize,
  formatInfo,
  GIF_FPS,
  QUALITY_LEVELS,
  suggestedMbps,
  type EncoderInfo,
  type ExportSettings
} from '@shared/export'
import { formatTimecode } from '@engine/timecode'
import { sequenceDuration } from '@engine/timeline'
import { cancelExport, clearFinished, exportRange, missingIn, queueExport, retryExport, useExports, type QueuedExport } from '@renderer/features/exports'
import { ipcMessage } from '@renderer/features/tasks'
import { formatBytes } from '@renderer/lib/media'
import { useEditor } from '@renderer/store/editorStore'
import { Button, FieldRow, IconButton, NumberField, SelectField, Switch } from '@renderer/components/ui/primitives'
import { placeholders } from '@renderer/lib/templates'
import { cn } from '@renderer/lib/cn'
import { Shell } from './Shell'

type View = 'local' | 'device' | 'social' | 'queue'
const PREF = 'filmflora.pref.export'

interface Remembered {
  settings: ExportSettings
  folder: string
}
function remembered(): Partial<Remembered> {
  try {
    const r = JSON.parse(localStorage.getItem(PREF) ?? '{}') as Partial<Remembered>
    return r.settings && EXPORT_FORMATS.some((f) => f.id === r.settings!.format) ? r : { folder: r.folder }
  } catch {
    return {}
  }
}

/** Keeps format, codec and frame rate in a combination that exists. */
function fix(s: ExportSettings): ExportSettings {
  const f = formatInfo(s.format)
  const codec = f.codecs.length && !f.codecs.includes(s.codec) ? f.codecs[0] : s.codec
  const fps = s.format === 'gif' && s.fps > 25 ? 15 : s.format !== 'gif' && s.fps < 24 ? 30 : s.fps
  return { ...s, codec, fps, rate: codec === 'prores' && s.rate.mode !== 'quality' ? { mode: 'quality', level: 'High' } : s.rate }
}

const inputClass = 'h-7 min-w-0 flex-1 rounded border border-line bg-panel-2 px-2 text-[12px] text-fg outline-none focus:border-accent'

export function ExportDialog() {
  const projectName = useEditor((s) => s.projectName)
  const sequence = useEditor((s) => s.sequence)
  const inPoint = useEditor((s) => s.inPoint)
  const outPoint = useEditor((s) => s.outPoint)
  const media = useEditor((s) => s.media)
  const jobs = useExports((s) => s.jobs)
  const active = jobs.filter((j) => j.status === 'running' || j.status === 'waiting').length
  const [saved] = useState(remembered)
  const [view, setView] = useState<View>(active > 0 ? 'queue' : 'local')
  const [name, setName] = useState(projectName)
  const [folder, setFolder] = useState(saved.folder ?? '')
  const [settings, setSettings] = useState<ExportSettings>(() => fix({ ...(saved.settings ?? DEFAULT_EXPORT), fps: sequence.fps }))
  const [preset, setPreset] = useState('')
  const [encoders, setEncoders] = useState<EncoderInfo[] | null>(null)
  const hasRange = inPoint !== null || outPoint !== null
  const [whole, setWhole] = useState(!hasRange)

  useEffect(() => {
    if (!saved.folder) void window.filmflora.export.folder().then((f) => setFolder((x) => x || f))
    void window.filmflora.export.encoders().then(setEncoders, () => setEncoders([]))
  }, [saved])

  const change = (p: Partial<ExportSettings>) => {
    setPreset('')
    setSettings((s) => fix({ ...s, ...p }))
  }
  const f = formatInfo(settings.format)
  const { out } = exportSize(sequence.resolution, settings.size)
  const range = exportRange(whole)
  const seconds = Math.max(0, range.to - range.from)
  const empty = sequenceDuration(sequence) === 0 || seconds < 0.01
  const coded = f.video && f.codecs.length > 0
  const hw = encoders?.find((e) => e.codec === settings.codec)
  const chosen = EXPORT_PRESETS.find((p) => p.id === preset)
  const shape = sequence.resolution.width / sequence.resolution.height
  const { rate } = settings
  const places = placeholders(sequence).length
  const gone = missingIn(sequence, media).length
  const problem =
    gone > 0
      ? `${gone === 1 ? 'A file this project uses is' : `${gone} files this project uses are`} missing. Locate ${gone === 1 ? 'it' : 'them'} in the Media tab before exporting.`
      : places > 0
        ? `The template still has ${places === 1 ? 'an empty place, which' : `${places} empty places, which`} will show as ${places === 1 ? 'a blank card' : 'blank cards'}.`
        : null

  const start = async () => {
    localStorage.setItem(PREF, JSON.stringify({ settings, folder } satisfies Remembered))
    setView('queue')
    await queueExport({ name, folder, settings, whole })
  }

  const sizeKey = typeof settings.size === 'object' ? 'custom' : String(settings.size)
  return (
    <Shell
      title="Export"
      width={760}
      footer={
        view === 'queue' ? (
          <>
            <span className="text-[11px] text-fg-dim">You can keep editing. Exports use the project as it was when you started them.</span>
            <Button className="ml-auto" disabled={jobs.length === active} onClick={clearFinished}>
              Clear Finished
            </Button>
          </>
        ) : (
          <>
            <span className="text-[11px] tabular-nums text-fg-dim" data-testid="export-summary">
              {formatTimecode(seconds, sequence.fps)}
              {f.video && ` · ${out.width} × ${out.height}`} · about {formatBytes(estimateBytes(settings, out, seconds))}
            </span>
            <Button variant="primary" className="ml-auto h-8 px-6" disabled={empty || !folder || gone > 0} onClick={() => void start()}>
              Export
            </Button>
          </>
        )
      }
    >
      <div className="flex min-h-[430px]">
        <div className="flex w-[170px] shrink-0 flex-col gap-1 border-r border-line p-2">
          {(
            [
              ['local', 'Local', Film],
              ['device', 'Device', MonitorSmartphone],
              ['social', 'Social Media', Share2],
              ['queue', 'Queue', ListVideo]
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setView(id)}
              aria-current={view === id}
              className={cn('flex h-9 items-center gap-2 rounded px-3 text-[12px]', view === id ? 'bg-accent/12 text-accent' : 'text-fg-muted hover:bg-hover hover:text-fg')}
            >
              <Icon size={15} /> {label}
              {id === 'queue' && active > 0 && <span className="ml-auto rounded-full bg-accent px-1.5 text-[10px] font-semibold text-accent-ink">{active}</span>}
            </button>
          ))}
        </div>
        {view === 'queue' ? (
          <Queue jobs={jobs} />
        ) : (
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-3">
            {view !== 'local' && (
              <div className="mb-2 grid grid-cols-2 gap-2 px-3">
                {EXPORT_PRESETS.filter((p) => p.group === view).map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      setSettings((s) => fix({ ...s, ...p.settings }))
                      setPreset(p.id)
                    }}
                    className={cn('flex flex-col items-start rounded border p-2.5 text-left', preset === p.id ? 'border-accent bg-accent/10' : 'border-line bg-panel-2 hover:border-[#55565e]')}
                  >
                    <span className="text-[12px] font-medium">{p.name}</span>
                    <span className="text-[11px] text-fg-dim">{p.hint}</span>
                  </button>
                ))}
              </div>
            )}
            {chosen?.aspect && Math.abs(chosen.aspect - shape) > 0.05 && (
              <p className="mx-3 mb-2 rounded border border-warn/30 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">
                {chosen.name} shows {chosen.aspect < 1 ? 'upright (9:16)' : 'wide (16:9)'} videos best, and this project is {sequence.resolution.width} × {sequence.resolution.height}.{' '}
                <button className="underline" onClick={() => useEditor.getState().openDialog('reframe')}>
                  Auto Reframe
                </button>{' '}
                can change its shape.
              </p>
            )}
            {problem && <p className="mx-3 mb-2 rounded border border-warn/30 bg-warn/10 px-2.5 py-1.5 text-[11px] text-warn">{problem}</p>}
            <FieldRow label="Name">
              <input aria-label="File name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
            </FieldRow>
            <FieldRow label="Save To">
              <span className="min-w-0 flex-1 truncate text-[12px] text-fg-muted" title={folder}>
                {folder}
              </span>
              <Button onClick={() => void window.filmflora.export.chooseFolder(folder).then((x) => x && setFolder(x))}>Choose…</Button>
            </FieldRow>
            <FieldRow label="Format">
              <SelectField value={settings.format} options={EXPORT_FORMATS.map((x) => x.id)} format={(id) => formatInfo(id).label} onChange={(format) => change({ format })} className="flex-1" />
              {coded && f.codecs.length > 1 && <SelectField value={settings.codec} options={f.codecs} format={(c) => CODEC_LABELS[c]} onChange={(codec) => change({ codec })} className="flex-1" />}
            </FieldRow>
            {f.video && (
              <>
                <FieldRow label="Resolution">
                  <SelectField
                    value={sizeKey}
                    options={[...EXPORT_HEIGHTS.map(String), 'project', 'custom']}
                    format={(v) => (v === 'project' ? `Project (${sequence.resolution.width} × ${sequence.resolution.height})` : v === 'custom' ? 'Custom size' : v === '2160' ? '4K (2160p)' : `${v}p`)}
                    onChange={(v) => change({ size: v === 'project' ? 'project' : v === 'custom' ? out : Number(v) })}
                    className="flex-1"
                  />
                  {typeof settings.size === 'object' && (
                    <>
                      <NumberField value={settings.size.width} min={16} max={8192} step={2} label="Width" onChange={(width) => change({ size: { ...(settings.size as typeof out), width } })} />
                      <span className="text-fg-dim">×</span>
                      <NumberField value={settings.size.height} min={16} max={8192} step={2} label="Height" onChange={(height) => change({ size: { ...(settings.size as typeof out), height } })} />
                    </>
                  )}
                </FieldRow>
                <FieldRow label="Frame Rate">
                  <SelectField value={String(settings.fps)} options={(settings.format === 'gif' ? GIF_FPS : EXPORT_FPS).map(String)} onChange={(v) => change({ fps: Number(v) })} format={(v) => `${v} fps`} className="flex-1" />
                </FieldRow>
              </>
            )}
            {coded && (
              <>
                {settings.codec !== 'prores' && (
                  <FieldRow label="Bitrate">
                    <SelectField
                      value={rate.mode}
                      options={['quality', 'vbr', 'cbr'] as const}
                      format={(m) => ({ quality: 'Automatic', vbr: 'Variable (VBR)', cbr: 'Constant (CBR)' })[m]}
                      onChange={(mode) => change({ rate: mode === 'quality' ? { mode, level: 'High' } : { mode, mbps: rate.mode === 'quality' ? suggestedMbps(out, settings.fps, settings.codec, rate.level) : rate.mbps } })}
                      className="flex-1"
                    />
                    {rate.mode !== 'quality' && <NumberField value={rate.mbps} min={0.5} max={400} step={0.5} unit="Mbps" label="Bitrate in Mbps" onChange={(mbps) => change({ rate: { ...rate, mbps } })} />}
                  </FieldRow>
                )}
                {rate.mode === 'quality' && (
                  <FieldRow label="Quality">
                    <div className="flex w-full gap-1">
                      {QUALITY_LEVELS.map((q) => (
                        <button
                          key={q}
                          aria-pressed={rate.level === q}
                          onClick={() => change({ rate: { mode: 'quality', level: q } })}
                          className={cn('h-7 flex-1 rounded border text-[12px]', rate.level === q ? 'border-accent bg-accent/12 text-accent' : 'border-line bg-panel-2 text-fg-muted hover:text-fg')}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </FieldRow>
                )}
              </>
            )}
            {f.audio && settings.format !== 'wav' && !(coded && settings.codec === 'prores') && (
              <FieldRow label="Sound">
                <SelectField value={String(settings.audioKbps)} options={['128', '192', '256', '320']} format={(v) => `${v} kbps`} onChange={(v) => change({ audioKbps: Number(v) })} className="flex-1" />
              </FieldRow>
            )}
            <FieldRow label="Range">
              <SelectField value={whole ? 'all' : 'range'} options={hasRange ? (['all', 'range'] as const) : (['all'] as const)} format={(v) => (v === 'all' ? 'Whole timeline' : 'From In to Out')} onChange={(v) => setWhole(v === 'all')} className="flex-1" />
            </FieldRow>
            {(settings.codec === 'h264' || settings.codec === 'h265') && coded && (
              <FieldRow label="GPU Encoding">
                <Switch checked={settings.hardware && !!hw} onChange={(hardware) => change({ hardware })} label="Encode on the graphics card" />
                <span className="text-[11px] text-fg-dim">{encoders === null ? 'Checking the graphics card…' : hw ? `${hw.label}` : 'This graphics card has no encoder for this codec'}</span>
              </FieldRow>
            )}
          </div>
        )}
      </div>
    </Shell>
  )
}

const clock = (s: number) => (s < 60 ? `${Math.max(1, Math.round(s))} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`)

function describe(j: QueuedExport): string {
  if (j.status === 'running') return [j.stage, j.speed && `${j.speed.toFixed(0)} fps`, j.eta !== undefined && `${clock(j.eta)} left`, j.encoder].filter(Boolean).join(' · ')
  if (j.status === 'done') return [formatBytes(j.result?.bytes), j.seconds && `in ${clock(j.seconds)}`, formatInfo(j.settings.format).codecs.length > 0 && j.encoder, j.note].filter(Boolean).join(' · ')
  return j.error ?? j.stage
}

function Queue({ jobs }: { jobs: QueuedExport[] }) {
  if (jobs.length === 0) return <p className="m-auto px-8 text-center text-[12px] text-fg-muted">Nothing is being exported. Choose a format and press Export; you can line up several at once.</p>
  const show = (path: string, open: boolean) => void window.filmflora.export.show(path, open).catch((e) => useEditor.getState().pushToast(`${ipcMessage(e)}.`, 'warning'))
  return (
    <ul className="flex min-w-0 flex-1 flex-col">
      {jobs.map((j) => (
        <li key={j.id} data-testid="export-job" data-status={j.status} className="flex items-center gap-3 border-b border-line-soft px-4 py-3">
          <span className={cn('shrink-0', j.status === 'done' ? 'text-accent' : j.status === 'failed' ? 'text-warn' : 'text-fg-dim')}>
            {j.status === 'done' ? <CircleCheck size={18} /> : j.status === 'failed' ? <CircleAlert size={18} /> : j.status === 'running' ? <Film size={18} /> : <Clock3 size={18} />}
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className="truncate text-[12px] font-medium">{j.result?.path.split(/[\\/]/).pop() ?? j.name}</span>
              <span className="shrink-0 text-[11px] text-fg-dim">{formatInfo(j.settings.format).label}</span>
              {j.status === 'running' && <span className="ml-auto text-[11px] tabular-nums text-fg-muted">{Math.round(j.progress * 100)}%</span>}
            </div>
            {j.status === 'running' && (
              <div role="progressbar" aria-label={`Exporting ${j.name}`} aria-valuenow={Math.round(j.progress * 100)} className="my-1.5 h-1.5 overflow-hidden rounded-full bg-raised">
                <div className="h-full rounded-full bg-accent" style={{ width: `${j.progress * 100}%` }} />
              </div>
            )}
            <div className={cn('text-[11px] leading-snug', j.status === 'failed' ? 'text-warn' : 'text-fg-dim')}>{describe(j)}</div>
          </div>
          {j.status === 'done' && (
            <>
              <IconButton label="Play" onClick={() => show(j.result!.path, true)}>
                <Play size={15} />
              </IconButton>
              <IconButton label="Show in folder" onClick={() => show(j.result!.path, false)}>
                <FolderOpen size={15} />
              </IconButton>
            </>
          )}
          {(j.status === 'running' || j.status === 'waiting') && (
            <IconButton label="Cancel export" onClick={() => cancelExport(j.id)}>
              <X size={15} />
            </IconButton>
          )}
          {(j.status === 'failed' || j.status === 'canceled') && (
            <IconButton label="Try again" onClick={() => retryExport(j.id)}>
              <RotateCcw size={15} />
            </IconButton>
          )}
        </li>
      ))}
    </ul>
  )
}

/** Plays the file made by "Render preview". */
export function RenderedDialog() {
  const url = useEditor((s) => s.renderedPreview)
  return (
    <Shell title="Rendered Preview" width={860}>
      {url && <video src={url} controls autoPlay className="mx-auto max-h-[70vh] w-full bg-black" />}
    </Shell>
  )
}
