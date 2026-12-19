import { memo, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ContextMenu, DropdownMenu } from 'radix-ui'
import { openCompound } from '@renderer/features/compound'
import { Boxes,
  ArrowDownUp,
  AudioLines,
  Check,
  FileQuestion,
  Link2,
  CircleCheck,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Image,
  LayoutGrid,
  List,
  Loader2,
  MicVocal,
  MonitorUp,
  Plus,
  Trash2,
  TriangleAlert,
  Upload,
  Video,
  Webcam,
  Zap,
  ZapOff
} from 'lucide-react'
import type { MediaAsset } from '@shared/project'
import { formatDuration } from '@engine/timecode'
import { openRecorder } from '@renderer/features/recorder'
import { useEditor, type MediaSort } from '@renderer/store/editorStore'
import { IconButton, menuContentClass, menuItemClass, menuSeparatorClass, SearchInput, Tip } from '@renderer/components/ui/primitives'
import { cn, isMac } from '@renderer/lib/cn'
import { activeDrag, endDrag, readDrop, startDrag } from '@renderer/lib/dnd'
import { formatBytes } from '@renderer/lib/media'
import { PeaksWave } from '@renderer/components/media/PeaksWave'
import { CategorySidebar } from './CategorySidebar'
import { MiniWave } from './Thumbs'

const SORTS: [MediaSort, string][] = [
  ['added', 'Date Added'],
  ['name', 'Name'],
  ['duration', 'Duration'],
  ['type', 'Type']
]

const TYPE_ICON = { video: Video, audio: AudioLines, image: Image } as const
const FOLDER_PREFIX = 'folder:'
const BASE_CATEGORIES = ['Project Media', 'Video', 'Audio', 'Images']

/** Paths of OS files in a drop (empty when the drag carries no files). */
export function droppedFilePaths(e: React.DragEvent): string[] {
  const api = window.filmflora?.media
  if (!api) return []
  return Array.from(e.dataTransfer.files)
    .map((f) => api.pathForFile(f))
    .filter(Boolean)
}

export const hasOsFiles = (e: React.DragEvent): boolean => e.dataTransfer.types.includes('Files')

function Spinner() {
  return <Loader2 size={16} className="animate-spin text-fg-dim" />
}

/** Library thumbnail. Hovering a video scrubs through its filmstrip. */
const MediaThumb = memo(function MediaThumb({ asset, scrub }: { asset: MediaAsset; scrub: boolean }) {
  const [pos, setPos] = useState<number | null>(null)

  if (asset.missing) {
    return (
      <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-[#2a2022] text-warn">
        <FileQuestion size={18} />
        <span className="text-[10px]">Missing</span>
      </div>
    )
  }
  if (asset.type === 'audio') {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-gradient-to-br from-[#1d3a31] to-[#152320]">
        {asset.waveform ? (
          <PeaksWave url={asset.waveform.url} peaksPerSecond={asset.waveform.peaksPerSecond} points={120} className="h-[70%] w-[86%] text-[#4fd6a0]" />
        ) : !asset.jobErrors?.waveform ? (
          <MiniWave seed={asset.hue * 31} className="h-8 w-[78%] animate-pulse text-[#4fd6a0]/40" />
        ) : (
          <MiniWave seed={asset.hue * 31} className="h-8 w-[78%] text-[#4fd6a0]" />
        )}
      </div>
    )
  }

  const fs = asset.filmstrip
  const tileAspect = fs ? fs.tileWidth / fs.tileHeight : 16 / 9
  const idx = fs && pos !== null ? Math.min(fs.frames - 1, Math.floor(pos * fs.frames)) : null

  return (
    <div
      className={cn('absolute inset-0 flex items-center justify-center', asset.type === 'image' ? 'checker' : 'bg-black')}
      onPointerMove={
        scrub && fs
          ? (e) => {
              const r = e.currentTarget.getBoundingClientRect()
              setPos(Math.min(0.999, Math.max(0, (e.clientX - r.left) / r.width)))
            }
          : undefined
      }
      onPointerLeave={() => setPos(null)}
    >
      {fs && idx !== null ? (
        <>
          <div
            className="h-full max-w-full"
            style={{
              aspectRatio: String(tileAspect),
              backgroundImage: `url("${fs.url}")`,
              backgroundSize: `${fs.frames * 100}% 100%`,
              backgroundPosition: `${fs.frames > 1 ? (idx / (fs.frames - 1)) * 100 : 0}% 0`
            }}
          />
          <span className="pointer-events-none absolute inset-y-0 w-px bg-accent" style={{ left: `${pos! * 100}%` }} />
        </>
      ) : asset.thumbUrl ? (
        <img src={asset.thumbUrl} alt="" draggable={false} className={cn('h-full w-full', asset.type === 'image' ? 'object-contain' : 'object-cover')} />
      ) : asset.jobErrors?.thumbnail ? (
        <Tip label={asset.jobErrors.thumbnail}>
          <TriangleAlert size={16} className="text-warn" />
        </Tip>
      ) : (
        <Spinner />
      )}
    </div>
  )
})

function UsedBadge() {
  return (
    <Tip label="Used in timeline">
      <span className="absolute left-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/60 text-accent">
        <CircleCheck size={13} />
      </span>
    </Tip>
  )
}

function ProxyBadge({ asset }: { asset: MediaAsset }) {
  const p = asset.proxy
  if (!p) return null
  if (p.status === 'done') {
    return (
      <Tip label={`Proxy ready (${p.width}×${p.height}) — previews use it for smooth playback`}>
        <span className="rounded bg-accent/90 px-1 text-[9px] font-bold leading-[14px] text-accent-ink">PROXY</span>
      </Tip>
    )
  }
  if (p.status === 'failed') {
    return (
      <Tip label={p.error ?? 'Proxy failed'}>
        <span className="rounded bg-warn/90 px-1 text-[9px] font-bold leading-[14px] text-black">PROXY!</span>
      </Tip>
    )
  }
  return null
}

function ProxyProgress({ asset }: { asset: MediaAsset }) {
  const p = asset.proxy
  if (!p || (p.status !== 'queued' && p.status !== 'running')) return null
  return (
    <Tip label={p.status === 'queued' ? 'Proxy queued' : `Creating proxy… ${Math.round(p.progress * 100)}%`}>
      <div className="absolute inset-x-0 bottom-0 h-1 bg-black/60">
        <div className="h-full bg-accent transition-[width]" style={{ width: `${Math.max(3, p.progress * 100)}%` }} />
      </div>
    </Tip>
  )
}

function describe(asset: MediaAsset): string {
  const parts = [asset.name]
  if (asset.width) parts.push(`${asset.width}×${asset.height}${asset.fps ? ` · ${asset.fps} fps` : ''}`)
  if (asset.type !== 'image') parts.push(formatDuration(asset.duration))
  const codecs = [asset.videoCodec, asset.audioCodec].filter(Boolean).join(' / ')
  if (codecs) parts.push(codecs)
  if (asset.size) parts.push(formatBytes(asset.size))
  if (asset.path) parts.push(asset.path)
  return parts.join('\n')
}

/** Right-click menu for one media item (acts on the whole selection when the item is part of it). */
function MediaContextMenu({ asset, targets, folders, children }: { asset: MediaAsset; targets: MediaAsset[]; folders: string[]; children: React.ReactNode }) {
  const a = useEditor.getState()
  const real = !!asset.path && !asset.missing
  const reveal = isMac() ? 'Reveal in Finder' : 'Show in Explorer'
  const ids = targets.map((t) => t.id)
  return (
    <ContextMenu.Root modal={false}>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content className={menuContentClass}>
          <ContextMenu.Item className={menuItemClass} onSelect={() => targets.forEach((t) => a.placeMediaAsset(t))}>
            <Plus size={14} /> Add to Timeline
          </ContextMenu.Item>
          {asset.missing && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => a.openDialog('relink')}>
              <Link2 size={14} /> Locate Missing Files…
            </ContextMenu.Item>
          )}
          {asset.compound && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => openCompound(asset.id)}>
              <Boxes size={14} /> Open Compound Clip
            </ContextMenu.Item>
          )}
          {real && (
            <ContextMenu.Item className={menuItemClass} onSelect={() => a.revealMedia(asset.id)}>
              <FolderOpen size={14} /> {reveal}
            </ContextMenu.Item>
          )}
          {real && asset.type === 'video' && !asset.animated && (
            <>
              <ContextMenu.Separator className={menuSeparatorClass} />
              {asset.proxy?.status === 'done' || asset.proxy?.status === 'failed' ? (
                <ContextMenu.Item className={menuItemClass} onSelect={() => a.deleteProxy(asset.id)}>
                  <ZapOff size={14} /> Delete Proxy
                </ContextMenu.Item>
              ) : asset.proxy ? (
                <ContextMenu.Item className={menuItemClass} onSelect={() => a.deleteProxy(asset.id)}>
                  <ZapOff size={14} /> Cancel Proxy
                </ContextMenu.Item>
              ) : (
                <ContextMenu.Item className={menuItemClass} onSelect={() => targets.forEach((t) => a.createProxy(t.id))}>
                  <Zap size={14} /> Create Proxy
                </ContextMenu.Item>
              )}
            </>
          )}
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Sub>
            <ContextMenu.SubTrigger className={menuItemClass}>
              <FolderInput size={14} /> Move to Folder
            </ContextMenu.SubTrigger>
            <ContextMenu.Portal>
              <ContextMenu.SubContent className={menuContentClass}>
                <ContextMenu.Item className={menuItemClass} onSelect={() => a.moveMediaToFolder(ids, '')}>
                  <span className="flex w-4 justify-center">{asset.folder === '' && <Check size={13} className="text-accent" />}</span>
                  No Folder
                </ContextMenu.Item>
                {folders.map((f) => (
                  <ContextMenu.Item key={f} className={menuItemClass} onSelect={() => a.moveMediaToFolder(ids, f)}>
                    <span className="flex w-4 justify-center">{asset.folder === f && <Check size={13} className="text-accent" />}</span>
                    {f}
                  </ContextMenu.Item>
                ))}
              </ContextMenu.SubContent>
            </ContextMenu.Portal>
          </ContextMenu.Sub>
          <ContextMenu.Separator className={menuSeparatorClass} />
          <ContextMenu.Item className={menuItemClass} onSelect={() => a.removeMedia(ids)}>
            <Trash2 size={14} /> Delete from Project{targets.length > 1 ? ` (${targets.length})` : ''}
          </ContextMenu.Item>
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}

function NewFolderInput({ onDone }: { onDone: () => void }) {
  const create = useEditor((s) => s.createMediaFolder)
  const setCategory = useEditor((s) => s.setLibraryCategory)
  const [name, setName] = useState('')
  const commit = () => {
    const made = create(name)
    if (made) setCategory('media', FOLDER_PREFIX + made)
    onDone()
  }
  return (
    <div className="border-t border-line-soft p-1.5">
      <input
        autoFocus
        aria-label="New folder name"
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') commit()
          if (e.key === 'Escape') onDone()
        }}
        onBlur={() => (name.trim() ? commit() : onDone())}
        placeholder="Folder name"
        className="h-6 w-full rounded border border-accent bg-panel px-1.5 text-[11px] text-fg outline-none"
      />
    </div>
  )
}

export function MediaPanel() {
  const media = useEditor((s) => s.media)
  const mediaFolders = useEditor((s) => s.mediaFolders)
  // Only the files in use, so dragging a clip doesn't redraw the library.
  const usedIds = useEditor(useShallow((s) => [...new Set(s.sequence.clips.map((c) => c.mediaId))]))
  const category = useEditor((s) => s.libraryCategory.media)
  const setCategory = useEditor((s) => s.setLibraryCategory)
  const search = useEditor((s) => s.librarySearch.media ?? '')
  const setSearch = useEditor((s) => s.setLibrarySearch)
  const view = useEditor((s) => s.mediaView)
  const setView = useEditor((s) => s.setMediaView)
  const sort = useEditor((s) => s.mediaSort)
  const setSort = useEditor((s) => s.setMediaSort)
  const place = useEditor((s) => s.placeMediaAsset)
  const importMedia = useEditor((s) => s.importMedia)
  const importing = useEditor((s) => s.importing)
  const moveToFolder = useEditor((s) => s.moveMediaToFolder)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [addingFolder, setAddingFolder] = useState(false)
  const [osDrag, setOsDrag] = useState(false)
  const dragDepth = useRef(0)

  const used = useMemo(() => new Set(usedIds), [usedIds])
  const folders = useMemo(() => [...mediaFolders].sort((a, b) => a.localeCompare(b)), [mediaFolders])
  const categories = [...BASE_CATEGORIES, ...folders.map((f) => FOLDER_PREFIX + f)]
  const activeCategory = categories.includes(category) ? category : 'Project Media'
  const currentFolder = activeCategory.startsWith(FOLDER_PREFIX) ? activeCategory.slice(FOLDER_PREFIX.length) : ''

  const list = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = media.filter((m) => {
      if (q && !m.name.toLowerCase().includes(q)) return false
      if (activeCategory === 'Video') return m.type === 'video'
      if (activeCategory === 'Audio') return m.type === 'audio'
      if (activeCategory === 'Images') return m.type === 'image'
      if (activeCategory.startsWith(FOLDER_PREFIX)) return m.folder === activeCategory.slice(FOLDER_PREFIX.length)
      return true
    })
    const cmp: Record<MediaSort, (a: MediaAsset, b: MediaAsset) => number> = {
      added: (a, b) => b.addedAt - a.addedAt,
      name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }),
      duration: (a, b) => b.duration - a.duration,
      type: (a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)
    }
    return [...filtered].sort(cmp[sort])
  }, [media, search, activeCategory, sort])

  const targetsFor = (m: MediaAsset) => (selected.has(m.id) ? media.filter((x) => selected.has(x.id)) : [m])

  const onItemClick = (e: React.MouseEvent, m: MediaAsset) => {
    if (e.ctrlKey || e.metaKey) {
      setSelected((s) => {
        const n = new Set(s)
        if (n.has(m.id)) n.delete(m.id)
        else n.add(m.id)
        return n
      })
    } else if (e.shiftKey && selected.size > 0) {
      const ids = list.map((x) => x.id)
      const anchor = ids.findIndex((id) => selected.has(id))
      const here = ids.indexOf(m.id)
      const [a, b] = anchor < here ? [anchor, here] : [here, anchor]
      setSelected(new Set(ids.slice(a, b + 1)))
    } else {
      setSelected(new Set([m.id]))
    }
  }

  const onContextMenuItem = (m: MediaAsset) => {
    if (!selected.has(m.id)) setSelected(new Set([m.id]))
  }

  const dragStart = (e: React.DragEvent, m: MediaAsset) => startDrag(e, { source: 'media', assetId: m.id, kind: m.type })

  // ---- OS files dropped onto the panel
  const dropZone = {
    onDragEnter: (e: React.DragEvent) => {
      if (!hasOsFiles(e)) return
      dragDepth.current++
      setOsDrag(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!hasOsFiles(e)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (dragDepth.current === 0) setOsDrag(false)
    },
    onDragOver: (e: React.DragEvent) => {
      if (!hasOsFiles(e)) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'copy'
    },
    onDrop: (e: React.DragEvent) => {
      if (!hasOsFiles(e)) return
      e.preventDefault()
      dragDepth.current = 0
      setOsDrag(false)
      const paths = droppedFilePaths(e)
      if (paths.length > 0) void importMedia(paths, { folder: currentFolder })
    }
  }

  const importMenu = (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="flex h-7 shrink-0 items-center gap-1.5 rounded bg-accent px-2.5 text-[12px] font-semibold text-accent-ink outline-none hover:bg-accent-hover">
        {importing > 0 ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
        Import
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className={menuContentClass}>
          <DropdownMenu.Item className={menuItemClass} onSelect={() => void importMedia('files', { folder: currentFolder })}>
            <Upload size={14} /> Import Media Files…
          </DropdownMenu.Item>
          <DropdownMenu.Item className={menuItemClass} onSelect={() => void importMedia('folder')}>
            <FolderPlus size={14} /> Import Media Folder…
          </DropdownMenu.Item>
          <DropdownMenu.Separator className={menuSeparatorClass} />
          <DropdownMenu.Item className={menuItemClass} onSelect={() => openRecorder('screen')}>
            <MonitorUp size={14} /> Record Screen
          </DropdownMenu.Item>
          <DropdownMenu.Item className={menuItemClass} onSelect={() => openRecorder('webcam')}>
            <Webcam size={14} /> Record Webcam
          </DropdownMenu.Item>
          <DropdownMenu.Item className={menuItemClass} onSelect={() => openRecorder('voice')}>
            <MicVocal size={14} /> Record Voiceover
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )

  return (
    <div className="flex min-h-0 flex-1">
      <CategorySidebar
        categories={categories}
        value={activeCategory}
        onChange={(c) => setCategory('media', c)}
        renderLabel={(c) =>
          c.startsWith(FOLDER_PREFIX) ? (
            <>
              <Folder size={12} className="shrink-0" />
              <span className="truncate">{c.slice(FOLDER_PREFIX.length)}</span>
            </>
          ) : (
            c
          )
        }
        onDropOn={{
          accepts: (c) => c.startsWith(FOLDER_PREFIX) || c === 'Project Media',
          drop: (c, e) => {
            const payload = readDrop(e) ?? activeDrag()
            if (payload?.source !== 'media') return
            const asset = media.find((m) => m.id === payload.assetId)
            if (!asset) return
            const ids = targetsFor(asset).map((m) => m.id)
            moveToFolder(ids, c.startsWith(FOLDER_PREFIX) ? c.slice(FOLDER_PREFIX.length) : '')
          }
        }}
        footer={
          addingFolder ? (
            <NewFolderInput onDone={() => setAddingFolder(false)} />
          ) : (
            <button onClick={() => setAddingFolder(true)} className="flex h-8 items-center gap-1.5 border-t border-line-soft px-3 text-[11px] text-fg-dim hover:text-fg">
              <FolderPlus size={13} /> New Folder
            </button>
          )
        }
      />
      <div className="relative flex min-w-0 flex-1 flex-col" {...dropZone}>
        <div className="flex shrink-0 items-center gap-1.5 p-2">
          {importMenu}
          <SearchInput value={search} onChange={(v) => setSearch('media', v)} placeholder="Search media" />
          <DropdownMenu.Root modal={false}>
            <Tip label="Sort">
              <DropdownMenu.Trigger className="flex h-7 w-7 shrink-0 items-center justify-center rounded text-fg-muted outline-none hover:bg-hover hover:text-fg">
                <ArrowDownUp size={15} />
              </DropdownMenu.Trigger>
            </Tip>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={4} className={menuContentClass}>
                {SORTS.map(([id, label]) => (
                  <DropdownMenu.Item key={id} className={menuItemClass} onSelect={() => setSort(id)}>
                    <span className="flex w-4 justify-center">{sort === id && <Check size={13} className="text-accent" />}</span>
                    {label}
                  </DropdownMenu.Item>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <IconButton label={view === 'grid' ? 'List view' : 'Thumbnail view'} onClick={() => setView(view === 'grid' ? 'list' : 'grid')}>
            {view === 'grid' ? <List size={15} /> : <LayoutGrid size={15} />}
          </IconButton>
        </div>

        {importing > 0 && (
          <div className="mx-2 mb-1.5 flex items-center gap-2 rounded bg-accent/10 px-2 py-1 text-[11px] text-fg-muted" role="status">
            <Loader2 size={12} className="animate-spin text-accent" /> Reading {importing} {importing === 1 ? 'file' : 'files'}…
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3" onPointerDown={(e) => e.target === e.currentTarget && setSelected(new Set())}>
          {media.length === 0 ? (
            <button
              onClick={() => void importMedia('files')}
              className="flex h-full min-h-[160px] w-full flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-line text-fg-dim transition-colors hover:border-accent hover:text-fg"
            >
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-accent/15 text-accent">
                <Plus size={20} />
              </span>
              <span className="text-[12px] font-medium">Import media files</span>
              <span className="text-[11px]">Video, audio and images — or drop files here</span>
            </button>
          ) : list.length === 0 ? (
            <div className="flex h-40 items-center justify-center text-[12px] text-fg-dim">No media matches this view</div>
          ) : view === 'grid' ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-x-2 gap-y-2.5">
              {list.map((m) => {
                const TypeIcon = TYPE_ICON[m.type]
                const isSel = selected.has(m.id)
                return (
                  <MediaContextMenu key={m.id} asset={m} targets={targetsFor(m)} folders={folders}>
                    <div
                      className="ff-card group flex min-w-0 flex-col gap-1"
                      draggable
                      title={describe(m)}
                      onDragStart={(e) => dragStart(e, m)}
                      onDragEnd={endDrag}
                      onClick={(e) => onItemClick(e, m)}
                      onContextMenu={() => onContextMenuItem(m)}
                      onDoubleClick={() => place(m)}
                    >
                      <div
                        className={cn(
                          'relative aspect-video overflow-hidden rounded-md border bg-panel-2 transition-colors',
                          isSel ? 'border-accent ring-1 ring-accent' : 'border-line-soft group-hover:border-accent/70'
                        )}
                      >
                        <MediaThumb asset={m} scrub />
                        {used.has(m.id) && <UsedBadge />}
                        <span className="absolute bottom-1 left-1 flex items-center gap-1 text-white/85">
                          <TypeIcon size={12} />
                          <ProxyBadge asset={m} />
                        </span>
                        {m.type !== 'image' && (
                          <span className="absolute bottom-1 right-1 rounded bg-black/65 px-1 text-[10px] tabular-nums text-white">{formatDuration(m.duration)}</span>
                        )}
                        <ProxyProgress asset={m} />
                        <Tip label="Add to timeline at playhead">
                          <button
                            aria-label={`Add ${m.name}`}
                            onClick={(e) => {
                              e.stopPropagation()
                              place(m)
                            }}
                            className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-ink opacity-0 shadow transition-opacity hover:bg-accent-hover focus-visible:opacity-100 group-hover:opacity-100"
                          >
                            <Plus size={13} strokeWidth={3} />
                          </button>
                        </Tip>
                      </div>
                      <span className={cn('truncate px-0.5 text-[11px] group-hover:text-fg', isSel ? 'text-fg' : 'text-fg-muted')}>{m.name}</span>
                    </div>
                  </MediaContextMenu>
                )
              })}
            </div>
          ) : (
            <div className="flex flex-col">
              <div className="flex h-7 items-center gap-2 border-b border-line-soft px-2 text-[11px] text-fg-dim">
                <span className="w-12" />
                <span className="grow">Name</span>
                <span className="w-16 text-right">Duration</span>
                <span className="w-20 text-right">Resolution</span>
                <span className="w-12 text-right">FPS</span>
                <span className="w-16 text-right">Size</span>
              </div>
              {list.map((m) => {
                const TypeIcon = TYPE_ICON[m.type]
                return (
                  <MediaContextMenu key={m.id} asset={m} targets={targetsFor(m)} folders={folders}>
                    <div
                      draggable
                      title={describe(m)}
                      onDragStart={(e) => dragStart(e, m)}
                      onDragEnd={endDrag}
                      onClick={(e) => onItemClick(e, m)}
                      onContextMenu={() => onContextMenuItem(m)}
                      onDoubleClick={() => place(m)}
                      className={cn('ff-card group flex h-10 items-center gap-2 rounded px-2 hover:bg-hover', selected.has(m.id) && 'bg-accent/12')}
                    >
                      <div className="relative h-7 w-12 shrink-0 overflow-hidden rounded">
                        <MediaThumb asset={m} scrub={false} />
                        <ProxyProgress asset={m} />
                      </div>
                      <TypeIcon size={13} className="shrink-0 text-fg-dim" />
                      <span className="grow truncate text-[12px] text-fg-muted group-hover:text-fg">{m.name}</span>
                      <ProxyBadge asset={m} />
                      {used.has(m.id) && <CircleCheck size={13} className="shrink-0 text-accent" />}
                      <span className="w-16 text-right text-[11px] tabular-nums text-fg-dim">{m.type === 'image' ? '—' : formatDuration(m.duration)}</span>
                      <span className="w-20 text-right text-[11px] tabular-nums text-fg-dim">{m.width ? `${m.width}×${m.height}` : '—'}</span>
                      <span className="w-12 text-right text-[11px] tabular-nums text-fg-dim">{m.fps ? Math.round(m.fps * 100) / 100 : '—'}</span>
                      <span className="w-16 text-right text-[11px] tabular-nums text-fg-dim">{m.size ? formatBytes(m.size) : '—'}</span>
                    </div>
                  </MediaContextMenu>
                )
              })}
            </div>
          )}
        </div>

        {osDrag && (
          <div className="pointer-events-none absolute inset-1 z-10 flex flex-col items-center justify-center gap-2 rounded-lg border-2 border-dashed border-accent bg-accent/10 text-[12px] font-medium text-fg">
            <Upload size={22} className="text-accent" />
            Drop to import{currentFolder ? ` into "${currentFolder}"` : ''}
          </div>
        )}
      </div>
    </div>
  )
}
