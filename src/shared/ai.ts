/** AI tools: the models they use and the work they do in the background. */

export type ModelId = 'speech-tiny' | 'speech-base' | 'speech-small' | 'portrait' | 'object' | 'subject'

export interface ModelFile {
  name: string
  url: string
  bytes: number
  sha256: string
}

export interface ModelSpec {
  id: ModelId
  name: string
  /** What it is for, in the user's words. */
  about: string
  license: string
  source: string
  files: readonly ModelFile[]
}

const hf = (repo: string, rev: string, file: string) => `https://huggingface.co/${repo}/resolve/${rev}/${file}`
const WHISPER = ['ggerganov/whisper.cpp', '5359861c739e955e79d9a303bcbc70fb988958b1'] as const
const SAM = ['Xenova/slimsam-77-uniform', '5850ab45f587c112167512ffef949107115e26a0'] as const

/** Every model is pinned to an exact version and checked against its SHA-256 after the download. */
export const MODELS: readonly ModelSpec[] = [
  {
    id: 'speech-tiny', name: 'Speech – Fast', about: 'Quick transcripts of clear speech.', license: 'MIT', source: 'Whisper (tiny)',
    files: [{ name: 'ggml-tiny.bin', url: hf(...WHISPER, 'ggml-tiny.bin'), bytes: 77691713, sha256: 'be07e048e1e599ad46341c8d2a135645097a538221678b7acdd1b1919c6e1b21' }]
  },
  {
    id: 'speech-base', name: 'Speech – Balanced', about: 'Better with accents and background noise.', license: 'MIT', source: 'Whisper (base)',
    files: [{ name: 'ggml-base.bin', url: hf(...WHISPER, 'ggml-base.bin'), bytes: 147951465, sha256: '60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe' }]
  },
  {
    id: 'speech-small', name: 'Speech – Accurate', about: 'Best for languages other than English. Slower.', license: 'MIT', source: 'Whisper (small)',
    files: [{ name: 'ggml-small.bin', url: hf(...WHISPER, 'ggml-small.bin'), bytes: 487601967, sha256: '1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b' }]
  },
  {
    id: 'portrait', name: 'Portrait Cutout', about: 'Separates people from their background.', license: 'Apache 2.0', source: 'MODNet',
    files: [{ name: 'modnet.onnx', url: hf('Xenova/modnet', 'fa2fa546052fba4c08921230a26cc69a333fca12', 'onnx/model.onnx'), bytes: 25888640, sha256: '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9' }]
  },
  {
    id: 'object', name: 'Object Cutout', about: 'Cuts out whatever you click.', license: 'Apache 2.0', source: 'SlimSAM',
    files: [
      { name: 'slimsam-encoder.onnx', url: hf(...SAM, 'onnx/vision_encoder.onnx'), bytes: 23276014, sha256: '9f8433273a6750b587779baa0cf5508111001bf7e7acfcf585d370139fd366d0' },
      { name: 'slimsam-decoder.onnx', url: hf(...SAM, 'onnx/prompt_encoder_mask_decoder.onnx'), bytes: 16557892, sha256: 'f4514391764fbd56e08e119060d874ecd7d52994bfb1968af159e12d4943b5bb' }
    ]
  },
  {
    id: 'subject', name: 'Subject Finder', about: 'Finds the main subject of a picture.', license: 'Apache 2.0', source: 'U²-Net (small)',
    files: [{ name: 'u2netp.onnx', url: hf('BritishWerewolf/U-2-Netp', '7112208dbac3a3642496c8d54e2f0f9bb3dc1dc8', 'onnx/model.onnx'), bytes: 4574861, sha256: '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8' }]
  }
]

export const modelSpec = (id: ModelId): ModelSpec => MODELS.find((m) => m.id === id)!
export const modelBytes = (m: ModelSpec): number => m.files.reduce((s, f) => s + f.bytes, 0)

export interface ModelState {
  id: ModelId
  installed: boolean
}

// ------------------------------------------------------------ captions

/** Language codes Whisper understands, the most used ones first. */
export const SPEECH_LANGUAGES: readonly (readonly [string, string])[] = [
  ['auto', 'Detect automatically'], ['en', 'English'], ['es', 'Spanish'], ['fr', 'French'], ['de', 'German'], ['it', 'Italian'], ['pt', 'Portuguese'], ['nl', 'Dutch'], ['pl', 'Polish'],
  ['ru', 'Russian'], ['uk', 'Ukrainian'], ['tr', 'Turkish'], ['ar', 'Arabic'], ['he', 'Hebrew'], ['fa', 'Persian'], ['hi', 'Hindi'], ['bn', 'Bengali'], ['ur', 'Urdu'], ['ta', 'Tamil'], ['te', 'Telugu'],
  ['mr', 'Marathi'], ['gu', 'Gujarati'], ['pa', 'Punjabi'], ['ne', 'Nepali'], ['zh', 'Chinese'], ['ja', 'Japanese'], ['ko', 'Korean'], ['vi', 'Vietnamese'], ['th', 'Thai'], ['id', 'Indonesian'], ['ms', 'Malay'],
  ['sv', 'Swedish'], ['da', 'Danish'], ['no', 'Norwegian'], ['fi', 'Finnish'], ['cs', 'Czech'], ['sk', 'Slovak'], ['hu', 'Hungarian'], ['ro', 'Romanian'], ['bg', 'Bulgarian'], ['el', 'Greek'], ['hr', 'Croatian'], ['sr', 'Serbian']
]

export interface TranscribeOptions {
  model: Extract<ModelId, `speech-${string}`>
  language: string
  /** Translate to English while transcribing. */
  translate: boolean
}
export interface SpokenWord {
  text: string
  /** Seconds from the start of the sound. */
  start: number
  end: number
}
export interface Transcript {
  language: string
  words: SpokenWord[]
}

// ------------------------------------------------------------ cutouts

/** A click on (or next to) the object, as fractions of the picture. */
export interface CutPoint {
  x: number
  y: number
  /** True: part of the object; false: not part of it. */
  keep: boolean
}
export type MatteSpec =
  | { kind: 'portrait'; from: number; to: number }
  /** Cuts out the clicked object at `at` and follows it both ways. */
  | { kind: 'object'; from: number; to: number; at: number; points: CutPoint[] }

/** Where a finished matte is stored (see engine/ai/matteFile). */
export interface MatteInfo {
  index: string
  data: string
}
/** One mask, for showing the selection before the whole clip is worked on. */
export interface MaskPicture {
  w: number
  h: number
  data: Uint8Array
}

// ------------------------------------------------------------ subjects

export interface SubjectResult {
  /** Samples per second. */
  rate: number
  /** Source time of the first sample. */
  from: number
  /** Per sample: centre x, y, width, height (fractions), confidence 0..1. */
  data: Float32Array
}

// ------------------------------------------------------------ text to speech

export interface Voice {
  /** "<provider>:<voice>" */
  id: string
  name: string
  language: string
}
