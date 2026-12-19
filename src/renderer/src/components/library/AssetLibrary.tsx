import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeftRight,
  AudioLines,
  Bot,
  Captions,
  ChevronLeft,
  ChevronRight,
  Clapperboard,
  FolderOpen,
  LayoutTemplate,
  LoaderCircle,
  Palette,
  Play,
  Plus,
  Square,
  Sticker,
  Type,
  Upload,
  WandSparkles,
  type LucideIcon
} from 'lucide-react'
import { formatDuration } from '@engine/timecode'
import { auditionSound, useSounds } from '@renderer/features/audio'
import { useEditor } from '@renderer/store/editorStore'
import { LIBRARY_CATEGORIES, LIBRARY_ITEMS, LIBRARY_TABS, type LibraryItem, type LibraryTabId } from '@renderer/lib/library'
import { SearchInput, Tip } from '@renderer/components/ui/primitives'
import { GLYPHS } from '@renderer/lib/glyphs'
import { cn } from '@renderer/lib/cn'
import { endDrag, startDrag } from '@renderer/lib/dnd'
import { showDropTarget } from '@renderer/components/timeline/dropTarget'
import { LibraryThumb } from './Thumbs'
import { MediaPanel } from './MediaPanel'
import { SubtitlesPanel } from './SubtitlesPanel'
import { CategorySidebar } from './CategorySidebar'

const TAB_ICONS: Record<LibraryTabId, LucideIcon> = {
  media: FolderOpen,
  stock: Clapperboard,
  audio: AudioLines,
  titles: Type,
  subtitles: Captions,
  transitions: ArrowLeftRight,
  effects: WandSparkles,
  filters: Palette,
  stickers: Sticker,
  templates: LayoutTemplate,
  ai: Bot
}

const ADD_HINT: Partial<Record<LibraryItem['kind'], string>> = {
  transition: 'Apply to selected clip',
  effect: 'Apply to selected clip',
  filter: 'Apply to selected clip',
  template: 'Use template',
  ai: 'Run tool'
}

/** Plays a library sound without adding it. */
function AuditionButton({ item }: { item: LibraryItem }) {
  const playing = useSounds((s) => s.playing === item.name)
  const making = useSounds((s) => s.making.includes(item.name))
  return (
    <button
      aria-label={`${playing ? 'Stop' : 'Listen to'} ${item.name}`}
      onClick={(e) => {
        e.stopPropagation()
        void auditionSound(item)
      }}
      className={cn('absolute inset-0 m-auto flex h-8 w-8 items-center justify-center rounded-full bg-black/55 text-white transition-opacity hover:bg-black/75 group-hover:opacity-100', !playing && !making && 'opacity-0')}
    >
      {making ? <LoaderCircle size={15} className="animate-spin" /> : playing ? <Square size={12} className="fill-current" /> : <Play size={14} className="fill-current" />}
    </button>
  )
}

function LibraryCard({ item }: { item: LibraryItem }) {
  const placeLibraryItem = useEditor((s) => s.placeLibraryItem)
  const draggable = item.kind !== 'template' && item.kind !== 'ai'
  return (
    <div
      className="ff-card group flex min-w-0 flex-col gap-1"
      draggable={draggable}
      onDragStart={(e) => startDrag(e, { source: 'library', itemId: item.id, kind: item.kind })}
      onDragEnd={() => {
        endDrag()
        showDropTarget(null)
      }}
      onDoubleClick={() => placeLibraryItem(item)}
    >
      <div className="relative aspect-video overflow-hidden rounded-md border border-line-soft bg-panel-2 transition-colors group-hover:border-accent/70">
        <LibraryThumb item={item} />
        {item.kind === 'audio' && <AuditionButton item={item} />}
        {item.duration !== undefined && item.kind !== 'sticker' && item.kind !== 'title' && (
          <span className="absolute bottom-1 right-1 rounded bg-black/65 px-1 text-[10px] tabular-nums text-white">{formatDuration(item.duration)}</span>
        )}
        <Tip label={ADD_HINT[item.kind] ?? 'Add to timeline at playhead'}>
          <button
            aria-label={`Add ${item.name}`}
            onClick={(e) => {
              e.stopPropagation()
              placeLibraryItem(item)
            }}
            className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-ink opacity-0 shadow transition-opacity hover:bg-accent-hover group-hover:opacity-100"
          >
            <Plus size={13} strokeWidth={3} />
          </button>
        </Tip>
      </div>
      <span className="truncate px-0.5 text-[11px] text-fg-muted group-hover:text-fg" title={item.name}>
        {item.name}
      </span>
    </div>
  )
}

function AiToolCard({ item }: { item: LibraryItem }) {
  const placeLibraryItem = useEditor((s) => s.placeLibraryItem)
  const Icon = GLYPHS[item.glyph ?? 'scene'] ?? Bot
  return (
    <button
      onClick={() => placeLibraryItem(item)}
      className="flex items-start gap-3 rounded-md border border-line-soft bg-panel-2 p-3 text-left transition-colors hover:border-accent/70 hover:bg-raised"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-gradient-to-br from-accent/30 to-[#7a5cff]/30 text-accent">
        <Icon size={18} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-[12px] font-medium text-fg">{item.name}</span>
        <span className="text-[11px] leading-snug text-fg-dim">{item.text}</span>
      </span>
    </button>
  )
}

/** Adds Lottie animations to the project's stickers. */
function ImportLottie() {
  const importSticker = useEditor((s) => s.importSticker)
  const setCategory = useEditor((s) => s.setLibraryCategory)
  return (
    <Tip label="Import a Lottie animation (.json)">
      <label className="flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded bg-raised px-2.5 text-[12px] font-medium text-fg hover:bg-hover">
        <Upload size={13} /> Lottie
        <input
          type="file"
          accept=".json"
          multiple
          data-testid="lottie-file"
          className="sr-only"
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            e.target.value = ''
            void Promise.all(files.map(importSticker)).then((ok) => ok.some(Boolean) && setCategory('stickers', 'Imported'))
          }}
        />
      </label>
    </Tip>
  )
}

function CatalogTab({ tab }: { tab: Exclude<LibraryTabId, 'media' | 'subtitles'> }) {
  const category = useEditor((s) => s.libraryCategory[tab])
  const search = useEditor((s) => s.librarySearch[tab] ?? '')
  const setSearch = useEditor((s) => s.setLibrarySearch)
  const setCategory = useEditor((s) => s.setLibraryCategory)
  const categories = LIBRARY_CATEGORIES[tab]

  const imported = useEditor((s) => s.importedStickers)
  const items = useMemo(() => {
    const q = search.trim().toLowerCase()
    const own: LibraryItem[] = imported.map((l) => ({ id: `stickers:lottie:${l.id}`, tab: 'stickers', category: 'Imported', name: l.name, kind: 'sticker', hue: 170, hue2: 220, duration: 4, glyph: `lottie:${l.id}` }))
    return [...(tab === 'stickers' ? own : []), ...LIBRARY_ITEMS].filter((i) => {
      if (i.tab !== tab) return false
      // Searching spans every category of the tab.
      if (q) return i.name.toLowerCase().includes(q) || i.category.toLowerCase().includes(q)
      if (category === 'Popular') return !!i.popular
      if (category === 'All') return true
      return i.category === category
    })
  }, [tab, category, search, imported])

  const label = LIBRARY_TABS.find((t) => t.id === tab)!.label
  return (
    <div className="flex min-h-0 flex-1">
      <CategorySidebar categories={categories} value={category} onChange={(c) => setCategory(tab, c)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-2 p-2">
          <SearchInput value={search} onChange={(v) => setSearch(tab, v)} placeholder={`Search ${label.toLowerCase()}`} />
          {tab === 'stickers' && <ImportLottie />}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {items.length === 0 ? (
            <div className="flex h-40 items-center justify-center px-6 text-center text-[12px] text-fg-dim">
              {search.trim() ? <>No results for “{search}”</> : 'Import a Lottie animation (.json) to use it as a sticker. WebM files with transparency can be imported as media.'}
            </div>
          ) : tab === 'ai' ? (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2">
              {items.map((i) => (
                <AiToolCard key={i.id} item={i} />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(104px,1fr))] gap-x-2 gap-y-2.5">
              {items.map((i) => (
                <LibraryCard key={i.id} item={i} />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

export function AssetLibrary() {
  const tab = useEditor((s) => s.libraryTab)
  const setTab = useEditor((s) => s.setLibraryTab)

  const bar = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ left: false, right: false })

  // Arrows appear while tabs are out of sight in a narrow panel.
  useEffect(() => {
    const el = bar.current
    if (!el) return
    const update = () => setMore({ left: el.scrollLeft > 1, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 })
    const ro = new ResizeObserver(update)
    ro.observe(el)
    el.addEventListener('scroll', update, { passive: true })
    return () => {
      ro.disconnect()
      el.removeEventListener('scroll', update)
    }
  }, [])
  useEffect(() => {
    bar.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [tab])
  const scrollTabs = (dir: -1 | 1) => bar.current?.scrollBy({ left: dir * 200, behavior: 'smooth' })
  const arrow = 'absolute bottom-px top-0 z-[2] flex w-6 items-center justify-center text-fg-muted hover:text-fg'

  return (
    <div className="flex h-full min-w-0 flex-col bg-panel">
      <div className="relative shrink-0">
      {more.left && (
        <button aria-label="Earlier tabs" onClick={() => scrollTabs(-1)} className={cn(arrow, 'left-0 bg-gradient-to-r from-panel from-60% to-transparent')}>
          <ChevronLeft size={16} />
        </button>
      )}
      {more.right && (
        <button aria-label="More tabs" onClick={() => scrollTabs(1)} className={cn(arrow, 'right-0 bg-gradient-to-l from-panel from-60% to-transparent')}>
          <ChevronRight size={16} />
        </button>
      )}
      <div
        ref={bar}
        role="tablist"
        onWheel={(e) => e.currentTarget.scrollBy({ left: e.deltaY || e.deltaX })}
        className="flex h-[52px] items-stretch overflow-x-auto border-b border-line px-1 [scrollbar-width:none]"
      >
        {LIBRARY_TABS.map((t) => {
          const Icon = TAB_ICONS[t.id]
          const active = t.id === tab
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={active}
              onClick={() => setTab(t.id)}
              className={cn(
                'relative flex min-w-[52px] shrink-0 flex-col items-center justify-center gap-0.5 px-1.5 text-[10.5px] transition-colors',
                active ? 'text-accent' : 'text-fg-muted hover:text-fg'
              )}
            >
              <Icon size={17} strokeWidth={active ? 2.2 : 1.8} />
              <span className="whitespace-nowrap">{t.label}</span>
              {active && <span className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-accent" />}
            </button>
          )
        })}
      </div>
      </div>
      {tab === 'media' ? <MediaPanel /> : tab === 'subtitles' ? <SubtitlesPanel /> : <CatalogTab key={tab} tab={tab} />}
    </div>
  )
}
