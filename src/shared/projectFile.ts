import type { Clip, MediaAsset, Sequence } from './project'

/** The .ffproj format: one JSON file that refers to media by path and contains everything else. */

export const PROJECT_EXT = 'ffproj'
export const isProjectPath = (path: string): boolean => path.toLowerCase().endsWith(`.${PROJECT_EXT}`)
export const PROJECT_VERSION = 1

export interface SavedLut {
  id: string
  name: string
  size: number
  /** The table as base64 of little-endian 32-bit floats. */
  data: string
}
export interface SavedSticker {
  id: string
  name: string
  data: unknown
}
export interface ProjectFile {
  app: 'FilmFlora'
  version: number
  name: string
  savedAt: string
  sequence: Sequence
  media: MediaAsset[]
  mediaFolders: string[]
  luts: SavedLut[]
  stickers: SavedSticker[]
  /** Media paths relative to the project file, so a project moved together with its media still opens. */
  relative?: Record<string, string>
}

export interface RecentProject {
  path: string
  name: string
  savedAt: string
  duration: number
  width: number
  height: number
  /** Small JPEG data URL. */
  thumb?: string
  /** The file is no longer there. */
  missing?: boolean
}

export interface OpenedProject {
  /** Null for an autosave of a project that was never saved. */
  path: string | null
  file: ProjectFile
}
export interface RecoveryInfo {
  name: string
  savedAt: string
  path: string | null
}

/** What is needed to find a project's media again. */
export interface MediaRef {
  id: string
  path: string
  relative?: string
}

const KEEP = ['id', 'name', 'type', 'duration', 'width', 'height', 'hasAudio', 'hue', 'folder', 'addedAt', 'path', 'size', 'fps', 'videoCodec', 'audioCodec', 'sampleRate', 'channels', 'bitrate', 'container', 'animated', 'compound'] as const

/** An asset without what is made again when the project is opened (previews, waveforms, proxies). */
export function packAsset(a: MediaAsset): MediaAsset {
  return Object.fromEntries(KEEP.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])) as unknown as MediaAsset
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObject) : [])
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const named = (v: unknown, fallback: string): string => (typeof v === 'string' && v ? v : fallback)

const CLIP_KINDS = ['video', 'image', 'audio', 'title', 'sticker']

/** Reads a timeline, leaving out what is damaged. Null when nothing can be made of it. */
function readSequence(v: unknown): Sequence | null {
  if (!isObject(v) || !isObject(v.resolution)) return null
  const { width, height } = v.resolution
  if (!finite(width) || !finite(height) || width < 16 || height < 16 || width > 8192 || height > 8192) return null
  const fps = finite(v.fps) && v.fps >= 1 && v.fps <= 240 ? v.fps : 30
  const tracks = list(v.tracks).filter((t) => typeof t.id === 'string' && (t.kind === 'video' || t.kind === 'audio'))
  const trackIds = new Set(tracks.map((t) => t.id))
  const clips = list(v.clips)
    .filter((c) => typeof c.id === 'string' && trackIds.has(c.trackId as string) && CLIP_KINDS.includes(c.kind as string) && finite(c.start) && finite(c.duration) && c.duration > 0)
    .map(
      (c): Clip =>
        ({
          ...c,
          name: named(c.name, 'Clip'),
          start: Math.max(0, c.start as number),
          sourceIn: finite(c.sourceIn) ? c.sourceIn : 0,
          speed: finite(c.speed) && c.speed > 0 ? c.speed : 1,
          reversed: c.reversed === true,
          muted: c.muted === true,
          hue: finite(c.hue) ? c.hue : 200,
          effects: list(c.effects).filter((e) => typeof e.presetId === 'string'),
          props: isObject(c.props) ? c.props : {},
          keyframes: isObject(c.keyframes) ? Object.fromEntries(Object.entries(c.keyframes).map(([k, kfs]) => [k, list(kfs).filter((f) => finite(f.t) && finite(f.v))])) : {}
        }) as unknown as Clip
    )
  return {
    ...(v as unknown as Sequence),
    id: named(v.id, 'sequence'),
    name: named(v.name, 'Main Sequence'),
    fps,
    resolution: { width, height },
    aspect: named(v.aspect, 'custom') as Sequence['aspect'],
    tracks: tracks.map((t) => ({ ...t, name: named(t.name, 'Track'), locked: t.locked === true, hidden: t.hidden === true, muted: t.muted === true, height: ['compact', 'tall'].includes(t.height as string) ? t.height : 'normal' })) as unknown as Sequence['tracks'],
    clips,
    markers: list(v.markers).filter((m) => typeof m.id === 'string' && finite(m.time)) as unknown as Sequence['markers']
  }
}

/** Steps that bring an older file up to the next version; index 0 turns version 1 into 2, and so on. */
const MIGRATIONS: ((f: Record<string, unknown>) => Record<string, unknown>)[] = []

/** Reads a project. Throws an explanation when it isn't one. */
export function parseProject(text: string): ProjectFile {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error('The file is damaged or is not a FilmFlora project')
  }
  if (!isObject(raw) || raw.app !== 'FilmFlora' || !finite(raw.version)) throw new Error('This is not a FilmFlora project')
  if (raw.version > PROJECT_VERSION) throw new Error('This project was made with a newer version of FilmFlora. Update FilmFlora to open it')
  for (let v = raw.version; v < PROJECT_VERSION; v++) raw = MIGRATIONS[v - 1](raw as Record<string, unknown>)
  const f = raw as Record<string, unknown>
  const sequence = readSequence(f.sequence)
  if (!sequence) throw new Error('The timeline in this project is damaged')
  const media = list(f.media)
    .filter((m) => typeof m.id === 'string' && ['video', 'audio', 'image'].includes(m.type as string))
    .map((m) => {
      const compound = m.compound === undefined ? undefined : readSequence(m.compound)
      return { ...packAsset(m as unknown as MediaAsset), name: named(m.name, 'Media'), duration: finite(m.duration) ? m.duration : 0, hue: finite(m.hue) ? m.hue : 200, folder: typeof m.folder === 'string' ? m.folder : '', addedAt: finite(m.addedAt) ? m.addedAt : 0, ...(compound ? { compound } : {}) }
    })
    .filter((m) => m.path !== undefined || m.compound)
  return {
    app: 'FilmFlora',
    version: PROJECT_VERSION,
    name: named(f.name, 'Untitled Project'),
    savedAt: named(f.savedAt, ''),
    sequence,
    media,
    mediaFolders: Array.isArray(f.mediaFolders) ? f.mediaFolders.filter((x): x is string => typeof x === 'string') : [],
    luts: list(f.luts).filter((l) => typeof l.id === 'string' && finite(l.size) && typeof l.data === 'string') as unknown as SavedLut[],
    stickers: list(f.stickers).filter((s) => typeof s.id === 'string' && isObject(s.data)) as unknown as SavedSticker[],
    relative: isObject(f.relative) ? (f.relative as Record<string, string>) : undefined
  }
}
