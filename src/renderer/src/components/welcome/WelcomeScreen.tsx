import { useState } from 'react'
import { FileVideo, FolderOpen, Plus, Settings, X } from 'lucide-react'
import type { AspectRatioId } from '@shared/project'
import { ASPECT_PRESETS } from '@shared/project'
import type { RecentProject } from '@shared/projectFile'
import { formatDuration } from '@engine/timecode'
import { forgetRecent, newProject, openProject, useProject } from '@renderer/features/project'
import { startTemplate } from '@renderer/features/templates'
import { useEditor } from '@renderer/store/editorStore'
import { LIBRARY_ITEMS } from '@renderer/lib/library'
import { projectTemplate } from '@renderer/lib/templates'
import { Logo } from '@renderer/components/ui/Logo'
import { Button, IconButton } from '@renderer/components/ui/primitives'
import { cn, isMac } from '@renderer/lib/cn'
import { UpdateButton } from '@renderer/components/topbar/UpdateButton'
import { LibraryThumb } from '@renderer/components/library/Thumbs'

const ASPECTS: { id: Exclude<AspectRatioId, 'custom'>; label: string }[] = [
  { id: '16:9', label: 'Widescreen' },
  { id: '9:16', label: 'Portrait' },
  { id: '1:1', label: 'Square' },
  { id: '4:5', label: 'Social' },
  { id: '21:9', label: 'Cinema' }
]

function when(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86_400_000)
  if (days === 0) return `Today, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: 'numeric' }) })
}

function RecentCard({ project: p }: { project: RecentProject }) {
  return (
    <div className="group relative flex flex-col gap-2" data-testid="recent-project">
      <button onClick={() => void openProject(p.path)} disabled={p.missing} title={p.path} className="flex flex-col gap-2 text-left disabled:opacity-50">
        <div className="relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-lg border border-line bg-black transition-colors group-hover:border-accent">
          {p.thumb ? <img src={p.thumb} alt="" className="h-full w-full object-contain" /> : <FileVideo size={28} className="text-fg-dim" />}
          {p.duration > 0 && <span className="absolute bottom-1.5 right-1.5 rounded bg-black/60 px-1.5 text-[10px] tabular-nums text-white">{formatDuration(p.duration)}</span>}
        </div>
        <div className="w-full px-0.5">
          <div translate="no" className="truncate text-[12px] font-medium text-fg group-hover:text-accent">
            {p.name}
          </div>
          <div className="text-[11px] text-fg-dim">{p.missing ? 'File not found' : when(p.savedAt)}</div>
        </div>
      </button>
      <IconButton label="Remove from list" size="sm" onClick={() => void forgetRecent(p.path)} className="absolute right-1.5 top-1.5 bg-black/60 text-white opacity-0 focus-visible:opacity-100 group-hover:opacity-100">
        <X size={13} />
      </IconButton>
    </div>
  )
}

export function WelcomeScreen() {
  const openDialog = useEditor((s) => s.openDialog)
  const recent = useProject((s) => s.recent)
  const [aspect, setAspect] = useState<Exclude<AspectRatioId, 'custom'>>('16:9')
  const templates = LIBRARY_ITEMS.filter((i) => i.kind === 'template')
  const mac = isMac()

  return (
    <div className="flex h-full flex-col bg-app">
      <div className="drag-region flex h-10 shrink-0 items-center gap-2 border-b border-line" style={{ paddingLeft: mac ? 80 : 12, paddingRight: mac ? 12 : 146 }}>
        <Logo size={20} />
        <span className="text-[13px] font-semibold">FilmFlora</span>
        <div className="ml-auto flex items-center gap-1">
          <UpdateButton />
          <IconButton label="Preferences" onClick={() => openDialog('preferences')}>
            <Settings size={16} />
          </IconButton>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[1080px] flex-col gap-10 px-10 py-10">
          <section className="flex flex-col gap-5 rounded-xl border border-line bg-gradient-to-br from-[#26383c] via-panel to-panel p-7">
            <div>
              <h1 className="text-[22px] font-semibold tracking-tight">Start creating</h1>
              <p className="mt-1 text-[13px] text-fg-muted">Choose an aspect ratio for your new project. You can change it at any time.</p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              {ASPECTS.map((a) => {
                const r = ASPECT_PRESETS[a.id]
                const s = 56 / Math.max(r.width, r.height)
                return (
                  <button
                    key={a.id}
                    onClick={() => setAspect(a.id)}
                    onDoubleClick={() => void newProject(a.id)}
                    aria-pressed={aspect === a.id}
                    className={cn(
                      'flex w-[96px] flex-col items-center gap-2 rounded-lg border p-3 transition-colors',
                      aspect === a.id ? 'border-accent bg-accent/10 text-accent' : 'border-line bg-panel-2 text-fg-muted hover:border-[#55565e] hover:text-fg'
                    )}
                  >
                    <span className="flex h-[60px] items-center">
                      <span className="rounded-[3px] border-2 border-current" style={{ width: r.width * s, height: r.height * s }} />
                    </span>
                    <span className="text-[12px] font-medium">{a.id}</span>
                    <span className="text-[10px] text-fg-dim">{a.label}</span>
                  </button>
                )
              })}
              <div className="ml-auto flex gap-2">
                <Button variant="secondary" className="h-9 px-4" onClick={() => void openProject()}>
                  <FolderOpen size={15} /> Open Project
                </Button>
                <Button variant="primary" className="h-9 px-5 text-[13px] font-semibold" onClick={() => void newProject(aspect)}>
                  <Plus size={16} /> New Project
                </Button>
              </div>
            </div>
          </section>

          <section>
            <h2 className="mb-3 text-[14px] font-semibold">Recent projects</h2>
            {recent.length === 0 ? (
              <p className="rounded-lg border border-dashed border-line px-5 py-8 text-center text-[12px] text-fg-dim">Projects you save appear here.</p>
            ) : (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
                {recent.map((p) => (
                  <RecentCard key={p.path} project={p} />
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-1 text-[14px] font-semibold">Start from a template</h2>
            <p className="mb-3 text-[12px] text-fg-muted">Titles, transitions and music are in place. Add your pictures and videos.</p>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(190px,1fr))] gap-4">
              {templates.map((t) => (
                <button key={t.id} data-testid="template" onClick={() => void startTemplate(t.presetId)} className="ff-card group flex flex-col gap-2 text-left">
                  <div className="relative aspect-video w-full overflow-hidden rounded-lg border border-line transition-colors group-hover:border-accent">
                    <LibraryThumb item={t} />
                  </div>
                  <div className="w-full px-0.5">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[12px] font-medium group-hover:text-accent">{t.name}</span>
                      <span className="ml-auto shrink-0 text-[10px] tabular-nums text-fg-dim">
                        {t.aspect} · {formatDuration(t.duration ?? 0)}
                      </span>
                    </div>
                    <div className="truncate text-[11px] text-fg-dim">{projectTemplate(t.presetId)?.about}</div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
