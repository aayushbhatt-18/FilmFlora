import {
  AudioLines,
  Captions,
  Crop,
  Highlighter,
  MicVocal,
  ScanFace,
  Scissors,
  VolumeX,
  Activity,
  Clapperboard,
  type LucideIcon
} from 'lucide-react'

/** AI-tool icons, keyed by the ids used in the library. */
export const GLYPHS: Record<string, LucideIcon> = {
  portrait: ScanFace,
  cutout: Scissors,
  scene: Clapperboard,
  reframe: Crop,
  highlight: Highlighter,
  captions: Captions,
  tts: MicVocal,
  silence: VolumeX,
  denoise: AudioLines,
  beat: Activity
}
