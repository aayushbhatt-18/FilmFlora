import type { Clip, MediaAsset } from '@shared/project'
import { sequenceDuration } from '@engine/timeline'
import { LIBRARY_ITEMS } from '@renderer/lib/library'
import { buildTemplate, placeholders, projectTemplate } from '@renderer/lib/templates'
import { useEditor } from '@renderer/store/editorStore'
import { placeSound } from './audio'
import { leaveProject, useProject } from './project'

const editor = () => useEditor.getState()

/** Starts a new project from a template. */
export async function startTemplate(id: string | undefined): Promise<void> {
  const template = projectTemplate(id)
  if (!template || !(await leaveProject())) return
  const sequence = buildTemplate(template)
  const length = sequenceDuration(sequence)
  editor().loadProject({ name: template.name, sequence, media: [], mediaFolders: [], luts: [], stickers: [], dirty: false })
  useProject.setState({ path: null, autosavedAt: null })
  editor().fitTimeline()
  const music = LIBRARY_ITEMS.find((i) => i.kind === 'audio' && i.name === template.music)
  const { session } = editor()
  const track = sequence.tracks.find((t) => t.kind === 'audio')!
  if (!music) return
  await placeSound(music, { trackId: track.id, time: 0 })
  // The music ends with the picture. This belongs to setting up, not to the user's undo history.
  useEditor.setState((s) => {
    if (s.session !== session || !s.sequence.tracks.includes(track)) return {}
    const untouched = s.past.length <= 1
    return {
      sequence: { ...s.sequence, clips: s.sequence.clips.map((c) => (c.trackId === track.id && c.start === 0 && c.mediaId ? { ...c, duration: Math.min(c.duration, length), props: { ...c.props, volume: -8, fadeOut: Math.min(1.5, length / 4) } } : c)) },
      selectedClipIds: [],
      ...(untouched ? { past: [], dirty: false } : {})
    }
  })
}

/** A place with the user's picture or video in it, keeping the template's timing and look. */
function filled(place: Clip, asset: MediaAsset): Clip {
  const video = asset.type === 'video'
  return {
    ...place,
    placeholder: undefined,
    kind: video ? 'video' : 'image',
    name: asset.name,
    mediaId: asset.id,
    hue: asset.hue,
    sourceIn: 0,
    // A video shorter than its place is slowed down to last long enough.
    speed: video && asset.duration < place.duration ? Math.max(0.1, asset.duration / place.duration) : 1
  }
}

const usable = (a: MediaAsset) => a.type !== 'audio' && !a.missing

/** Puts pictures and videos into the empty places, in order; starts over when there are fewer files than places. */
export function fillPlaces(assets: MediaAsset[]): void {
  const media = assets.filter(usable)
  const places = placeholders(editor().sequence)
  if (media.length === 0) {
    editor().pushToast('Choose at least one picture or video.', 'warning')
    return
  }
  const by = new Map(places.map((p, i) => [p.id, media[i % media.length]]))
  editor().edit((seq) => ({ clips: seq.clips.map((c) => (by.has(c.id) ? filled(c, by.get(c.id)!) : c)) }))
  editor().pushToast(places.length === 1 ? 'Filled 1 place.' : `Filled ${places.length} places.`, 'success')
}

/** Asks for files and fills the places with them. */
export async function chooseForPlaces(): Promise<void> {
  const assets = await editor().importMedia('files', { quiet: true })
  if (assets.length) fillPlaces(assets)
}

/** Fills the place under a drop. False when there is none there. */
export function fillPlaceAt(asset: MediaAsset, trackId: string | undefined, time: number | undefined): boolean {
  if (!trackId || time === undefined || !usable(asset)) return false
  const place = placeholders(editor().sequence).find((c) => c.trackId === trackId && time >= c.start && time < c.start + c.duration)
  if (!place || editor().sequence.tracks.find((t) => t.id === trackId)?.locked) return false
  editor().edit((seq) => ({ clips: seq.clips.map((c) => (c.id === place.id ? filled(c, asset) : c)) }))
  useEditor.setState({ selectedClipIds: [place.id] })
  return true
}
