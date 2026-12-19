import type { Clip, PropValue } from '@shared/project'
import { bool, color, num, str, type PropSpec } from './propSpec'
import { paramSpec, type ParamKey } from './effects/registry'

export type { BoolPropSpec, NumberPropSpec, PropSpec, StringPropSpec } from './propSpec'

/**
 * Property schema for every inspector-editable clip property.
 * The inspector builds its controls from this table, and the compositor reads
 * values through `getProp` so defaults live in exactly one place.
 */

export const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'add', 'darken', 'lighten', 'difference'] as const
export const MASK_SHAPES = ['none', 'rectangle', 'ellipse', 'star', 'heart', 'pen'] as const
export const EQ_PRESETS = ['Default', 'Voice Clarity', 'Bass Boost', 'Treble Lift', 'Podcast', 'Warm Radio', 'Telephone'] as const
export const VOICE_PRESETS = ['None', 'Deep', 'Bright', 'Robot', 'Echo Hall', 'Chipmunk', 'Walkie-Talkie', 'Megaphone', 'Underwater'] as const
export const SLOW_MOTION = ['Off', 'Frame Blending', 'Optical Flow'] as const
export const LENS_MODELS = ['Generic Wide', 'Action Cam 4K', 'Action Cam 2.7K', 'Drone 24mm', 'Phone Ultra-Wide'] as const
export const FONT_FAMILIES = [
  'Inter', 'Arial', 'Arial Black', 'Georgia', 'Times New Roman', 'Palatino Linotype', 'Courier New', 'Consolas', 'Impact', 'Trebuchet MS', 'Verdana', 'Segoe UI', 'Segoe Print', 'Comic Sans MS', 'Nirmala UI'
] as const
export const TEXT_ANIMATIONS = [
  'None', 'Typewriter', 'Fade', 'Fade Up', 'Bounce', 'Wave', 'Glitch', 'Pop', 'Slide Left', 'Zoom In', 'Drop', 'Spin', 'Flip', 'Blur', 'Stretch', 'Scramble'
] as const
export const TEXT_LOOPS = ['None', 'Wave', 'Pulse', 'Float', 'Shake', 'Flicker', 'Swing', 'Rainbow'] as const
export const TEXT_UNITS = ['Character', 'Word', 'Line', 'All at once'] as const
export const TEXT_PATHS = ['None', 'Arc', 'Arc Down', 'Circle', 'Wave'] as const
export const TEXT_DECORS = [
  'None', 'Left Bar', 'Underline', 'Top & Bottom', 'Frame', 'Corners', 'Brackets', 'Side Lines', 'Pill', 'Slant Box', 'Speech Bubble', 'Pointer', 'Band'
] as const
export const TEXT_SCROLLS = ['None', 'Up', 'Left'] as const
export const MOTION_ANIMATIONS = ['None', 'Fade', 'Zoom In', 'Zoom Out', 'Slide Up', 'Slide Down', 'Rotate In', 'Bounce', 'Ken Burns'] as const

type Wheel = 'lift' | 'gamma' | 'gain'
type Axis = 'X' | 'Y' | 'L'
const wheel = <W extends Wheel>(id: W, label: string) =>
  ({
    [`${id}X`]: num(`${label} X`, -100, 100, 0),
    [`${id}Y`]: num(`${label} Y`, -100, 100, 0),
    [`${id}L`]: num(`${label} Level`, -100, 100, 0)
  }) as Record<`${W}${Axis}`, PropSpec>
type Band = 'Red' | 'Orange' | 'Yellow' | 'Green' | 'Aqua' | 'Blue' | 'Purple' | 'Magenta'
const band = <B extends Band>(id: B) =>
  ({
    [`hsl${id}H`]: num(`${id} Hue`, -100, 100, 0),
    [`hsl${id}S`]: num(`${id} Saturation`, -100, 100, 0),
    [`hsl${id}L`]: num(`${id} Luminance`, -100, 100, 0)
  }) as Record<`hsl${B}${'H' | 'S' | 'L'}`, PropSpec>

export const PROP_SCHEMA = {
  // Transform
  posX: num('Position X', -4000, 4000, 0, 1, 'px'),
  posY: num('Position Y', -4000, 4000, 0, 1, 'px'),
  scale: num('Scale', 0, 500, 100, 1, '%'),
  rotation: num('Rotation', -360, 360, 0, 1, '°'),
  flipH: bool('Flip Horizontal'),
  flipV: bool('Flip Vertical'),
  // Crop: percent of the picture removed from each side
  cropL: num('Crop Left', 0, 95, 0, 0.1, '%'),
  cropT: num('Crop Top', 0, 95, 0, 0.1, '%'),
  cropR: num('Crop Right', 0, 95, 0, 0.1, '%'),
  cropB: num('Crop Bottom', 0, 95, 0, 0.1, '%'),
  // Compositing
  blendMode: str('Blend Mode', 'normal', BLEND_MODES),
  opacity: num('Opacity', 0, 100, 100, 1, '%'),
  // Video tools
  stabilization: bool('Stabilization'),
  stabilizationLevel: num('Smooth Level', 0, 100, 50),
  lensCorrection: bool('Lens Correction'),
  lensModel: str('Device Model', 'Generic Wide', LENS_MODELS),
  lensLevel: num('Adjust Level', 0, 100, 50),
  dropShadow: bool('Drop Shadow'),
  shadowDistance: num('Distance', 0, 100, 12),
  shadowBlur: num('Blur', 0, 100, 20),
  shadowOpacity: num('Opacity', 0, 100, 60, 1, '%'),
  autoEnhance: bool('Auto Enhance'),
  enhanceAmount: num('Amount', 0, 100, 80),
  // What Auto Enhance found for this clip (see picture.ts)
  enhanceFit: str('Enhance Fit', ''),
  // In-between frames when the clip has fewer frames than the project needs
  slowMotion: str('Smoothing', 'Off', SLOW_MOTION),
  chromaKey: bool('Chroma Key'),
  keyColor: color('Key Color', '#00FF00'),
  keyTolerance: num('Tolerance', 0, 100, 30),
  keyFeather: num('Edge Feather', 0, 100, 10),
  keySpill: num('Spill Suppression', 0, 100, 50),
  maskShape: str('Mask', 'none', MASK_SHAPES),
  // Position from the picture's centre and size, in percent of the picture
  maskX: num('Mask X', -150, 150, 0, 0.1, '%'),
  maskY: num('Mask Y', -150, 150, 0, 0.1, '%'),
  maskW: num('Mask Width', 1, 300, 60, 0.1, '%'),
  maskH: num('Mask Height', 1, 300, 60, 0.1, '%'),
  maskRot: num('Mask Rotation', -360, 360, 0, 1, '°'),
  maskRound: num('Corner Radius', 0, 100, 0, 1, '%'),
  // Pen mask: 'x,y,inX,inY,outX,outY;…' (see mask.ts)
  maskPath: str('Pen Path', ''),
  maskFeather: num('Feather', 0, 100, 0),
  maskInvert: bool('Invert Mask'),
  // AI cutouts: the person, or the object clicked on ('at|x,y,keep;…', see ai/mask.ts)
  aiPortrait: bool('AI Portrait'),
  smartCutout: bool('Smart Cutout'),
  cutPoints: str('Cutout Points', ''),
  cutShift: num('Shift Edge', -100, 100, 0),
  cutSoft: num('Edge Softness', 0, 100, 40),
  cutInvert: bool('Invert Cutout'),
  // Audio
  volume: num('Volume', -60, 12, 0, 0.1, 'dB'),
  pan: num('Balance', -100, 100, 0),
  fadeIn: num('Fade In', 0, 10, 0, 0.1, 's'),
  fadeOut: num('Fade Out', 0, 10, 0, 0.1, 's'),
  pitch: num('Pitch', -12, 12, 0, 1, 'st'),
  keepPitch: bool('Keep Pitch', true),
  denoise: bool('AI Audio Denoise'),
  denoiseLevel: num('Denoise Level', 0, 100, 50),
  ducking: bool('Audio Ducking'),
  duckAmount: num('Lower Others By', 0, 100, 50, 1, '%'),
  eqPreset: str('Equalizer', 'Default', EQ_PRESETS),
  voiceChanger: str('Voice Changer', 'None', VOICE_PRESETS),
  // Color
  exposure: num('Exposure', -100, 100, 0),
  brightness: num('Brightness', -100, 100, 0),
  contrast: num('Contrast', -100, 100, 0),
  saturation: num('Saturation', -100, 100, 0),
  vibrance: num('Vibrance', -100, 100, 0),
  temperature: num('Temperature', -100, 100, 0),
  tint: num('Tint', -100, 100, 0),
  highlights: num('Highlights', -100, 100, 0),
  shadows: num('Shadows', -100, 100, 0),
  whites: num('Whites', -100, 100, 0),
  blacks: num('Blacks', -100, 100, 0),
  vignette: num('Vignette', 0, 100, 0),
  // Color wheels: position on the hue disc and level
  ...wheel('lift', 'Lift'),
  ...wheel('gamma', 'Gamma'),
  ...wheel('gain', 'Gain'),
  // Curves: 'x,y;x,y;…' control points (see colorPro.ts)
  curveM: str('Master Curve', '0,0;1,1'),
  curveR: str('Red Curve', '0,0;1,1'),
  curveG: str('Green Curve', '0,0;1,1'),
  curveB: str('Blue Curve', '0,0;1,1'),
  ...band('Red'),
  ...band('Orange'),
  ...band('Yellow'),
  ...band('Green'),
  ...band('Aqua'),
  ...band('Blue'),
  ...band('Purple'),
  ...band('Magenta'),
  lut: str('LUT', ''),
  lutAmount: num('Intensity', 0, 100, 100, 1, '%'),
  // Color Match: the fitted transform (see colorPro.ts), empty = off
  match: str('Color Match', ''),
  matchAmount: num('Amount', 0, 100, 100, 1, '%'),
  // Title / text
  text: str('Text', 'Your Title Here'),
  fontFamily: str('Font', 'Inter', FONT_FAMILIES),
  fontSize: num('Size', 8, 400, 96, 1, 'px'),
  textColor: color('Color', '#FFFFFF'),
  bold: bool('Bold', true),
  italic: bool('Italic'),
  underline: bool('Underline'),
  textAlign: str('Alignment', 'center', ['left', 'center', 'right']),
  letterSpacing: num('Letter Spacing', -20, 100, 0),
  lineHeight: num('Line Height', 50, 300, 120, 1, '%'),
  strokeWidth: num('Stroke Width', 0, 20, 0, 1, 'px'),
  strokeColor: color('Stroke Color', '#000000'),
  textShadow: bool('Shadow'),
  bgBox: bool('Background Box'),
  bgColor: color('Box Color', '#00000099'),
  bgPad: num('Padding', 0, 200, 35, 1, '%'),
  bgRadius: num('Corner Radius', 0, 100, 14, 1, '%'),
  textGradient: bool('Gradient'),
  textColor2: color('Second Color', '#00D1C1'),
  gradientAngle: num('Gradient Angle', 0, 360, 90, 1, '°'),
  textShadowColor: color('Shadow Color', '#000000A6'),
  textShadowBlur: num('Shadow Blur', 0, 100, 18, 1, '%'),
  textShadowDistance: num('Shadow Distance', 0, 100, 6, 1, '%'),
  textShadowAngle: num('Shadow Angle', 0, 360, 90, 1, '°'),
  glow: num('Glow', 0, 100, 0),
  glowColor: color('Glow Color', '#00D1C1'),
  // Longest line as a share of the frame; longer lines wrap. 0 = never wrap.
  wrapWidth: num('Wrap Width', 0, 100, 0, 1, '%'),
  // Lines after the first, e.g. the role under a name
  subStyled: bool('Style Second Line'),
  subSize: num('Second Line Size', 20, 200, 60, 1, '%'),
  subColor: color('Second Line Color', '#FFFFFF'),
  textPath: str('Path', 'None', TEXT_PATHS),
  pathBend: num('Bend', 1, 100, 40, 1, '%'),
  decor: str('Decoration', 'None', TEXT_DECORS),
  decorColor: color('Decoration Color', '#00D1C1'),
  decorSize: num('Thickness', 1, 100, 10, 1, '%'),
  textScroll: str('Scroll', 'None', TEXT_SCROLLS),
  karaoke: bool('Karaoke Highlight'),
  karaokeColor: color('Highlight Color', '#FFD23F'),
  // Start of each word in clip seconds, comma separated; empty = spread evenly by length
  wordTimes: str('Word Times', ''),
  animUnit: str('Animate By', 'Character', TEXT_UNITS),
  animInTime: num('In Duration', 0.1, 5, 0.8, 0.05, 's'),
  animOutTime: num('Out Duration', 0.1, 5, 0.6, 0.05, 's'),
  animLoop: str('Loop Animation', 'None', TEXT_LOOPS),
  loopSpeed: num('Loop Speed', 10, 400, 100, 1, '%'),
  // Stickers ('#00000000' = the sticker's own colour)
  stickerColor: color('Color', '#00000000'),
  stickerSpeed: num('Animation Speed', 0, 400, 100, 5, '%'),
  // Animation presets
  animIn: str('In Animation', 'None', TEXT_ANIMATIONS),
  animOut: str('Out Animation', 'None', TEXT_ANIMATIONS),
  motionIn: str('In Animation', 'None', MOTION_ANIMATIONS),
  motionOut: str('Out Animation', 'None', MOTION_ANIMATIONS)
} satisfies Record<string, PropSpec>

export type SchemaKey = keyof typeof PROP_SCHEMA
/** Any clip property: a schema one, or a parameter of an applied effect or transition. */
export type PropKey = SchemaKey | ParamKey

/** The spec of a property. Parameter keys resolve through the preset registry. */
export function specOf(key: string): PropSpec | undefined {
  return (PROP_SCHEMA as Record<string, PropSpec>)[key] ?? paramSpec(key)
}

/** Crop fractions (0..1 per side) with at least 2 % of the picture left on each axis. */
export function cropOf(clip: Clip): { l: number; t: number; r: number; b: number } {
  const c = (k: PropKey) => Math.min(0.95, Math.max(0, getNum(clip, k) / 100))
  let l = c('cropL')
  let r = c('cropR')
  let t = c('cropT')
  let b = c('cropB')
  if (l + r > 0.98) {
    const k = 0.98 / (l + r)
    l *= k
    r *= k
  }
  if (t + b > 0.98) {
    const k = 0.98 / (t + b)
    t *= k
    b *= k
  }
  return { l, t, r, b }
}

export function getProp(clip: Clip, key: PropKey): PropValue {
  const v = clip.props[key]
  return v === undefined ? (specOf(key)?.default ?? 0) : v
}

export function getNum(clip: Clip, key: PropKey): number {
  const v = getProp(clip, key)
  return typeof v === 'number' ? v : Number(v) || 0
}

export function getBool(clip: Clip, key: PropKey): boolean {
  return getProp(clip, key) === true
}

export function getStr(clip: Clip, key: PropKey): string {
  return String(getProp(clip, key))
}
