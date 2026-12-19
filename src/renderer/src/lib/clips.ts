import { ASPECT_PRESETS, type AspectRatioId, type Clip, type Resolution, type Sequence, type Track } from '@shared/project'
import { newId } from '@engine/ids'

/** Factories for tracks, clips and empty timelines. */

export function makeTrack(kind: Track['kind'], index: number, name?: string): Track {
  return {
    id: newId(kind === 'video' ? 'vt' : 'at'),
    kind,
    name: name ?? `${kind === 'video' ? 'Video' : 'Audio'} ${index}`,
    locked: false,
    hidden: false,
    muted: false,
    height: 'normal'
  }
}

export function makeClip(partial: Partial<Clip> & Pick<Clip, 'trackId' | 'kind' | 'name' | 'start' | 'duration'>): Clip {
  return {
    id: newId('clip'),
    sourceIn: 0,
    speed: 1,
    reversed: false,
    muted: false,
    hue: 200,
    effects: [],
    props: {},
    keyframes: {},
    ...partial
  }
}

export function resolutionFor(aspect: AspectRatioId, custom?: Resolution): Resolution {
  if (aspect === 'custom') return custom ?? { width: 1920, height: 1080 }
  return ASPECT_PRESETS[aspect]
}

export function createEmptySequence(aspect: AspectRatioId = '16:9', custom?: Resolution): Sequence {
  return {
    id: newId('seq'),
    name: 'Main Sequence',
    fps: 30,
    resolution: resolutionFor(aspect, custom),
    aspect,
    tracks: [makeTrack('video', 2), makeTrack('video', 1), makeTrack('audio', 1), makeTrack('audio', 2)],
    clips: [],
    markers: []
  }
}
