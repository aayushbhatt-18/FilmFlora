import type { Clip, Sequence } from '@shared/project'
import { getBool, getNum, getStr } from '@engine/properties'
import { colorParams, isNeutral } from '@engine/colorAdjust'
import { CURVE_SAMPLES, curveTable, hslValues, parseMatch, wheelValues } from '@engine/colorPro'
import { activeEffects, filterAmount, paramUniforms, transitionAt, type ActiveTransition } from '@engine/effects/applied'
import { effectOrFilter, TRANSITIONS } from '@engine/effects/registry'
import { lutById } from '@engine/looks/library'
import { animatedClip, assetOf, clipGeometry, clipOpacity, drawCanvasLayer, drawPicture, isMediaLayer, isStillPicture, mediaDrawable, nestedFrame, setMediaLibrary, takesColor, visibleClipsAt, type ClipGeometry, type FrameOptions, type MediaDrawable, type RawFrame } from '../layers'
import { titleAnimating } from '@renderer/lib/textEngine'
import type { PreviewRenderer } from '../renderer'
import { prepOf, type Prep } from '../prep'
import { maskFeather, maskOutline, MAX_MASK_POINTS } from '@engine/mask'
import type { ExportPixels } from '@shared/export'
import { Readback } from './readback'
import { compile, PresetPrograms, setParams, type Program } from './programs'
import { BLEND_FS, BLEND_MODE_INDEX, BLUR_FS, COPY_FS, FULL_VS, LAYER_FS, LAYER_VS, LOOK_FS, OVER_FS, SHADOW_FS } from './shaders'
import { FLOW_FS, LUMA_FS, MASK_FS, PREP_FS, PREP_VS } from './prepShaders'

/**
 * WebGL2 preview compositor.
 *
 * Per visible clip, bottom to top:
 *   0. prep pass   — only when used: in-between frames for slow motion,
 *                    stabilization, lens correction, cutout, chroma key and
 *                    Auto Enhance, on the ungraded picture;
 *   1. layer pass  — the source (video frame, image, or a Canvas 2D drawing of
 *                    a title/sticker) is placed with its transform into a
 *                    transparent layer target, with the whole Color tab,
 *                    vignette and anti-aliased edges;
 *   2. effects     — effects and filters run in order. They work on the clip's
 *                    own picture, before it is placed, so a fisheye or a film
 *                    frame belongs to the clip however it is scaled or rotated;
 *      then the clip's mask cuts the placed layer;
 *   3. shadow pass — drop shadow from the layer's alpha, blurred, blended under it;
 *   4. transition  — while one runs, the previous clip on the track goes
 *                    through the same steps and a shader mixes both pictures;
 *   5. blend pass  — the layer is blended onto the composite with its blend
 *                    mode and opacity.
 * The composite is then copied to the canvas (or read back for snapshots).
 *
 * Textures for sources are cached per element and re-uploaded only when the
 * picture changes; render targets are pooled per size. Everything is freed on
 * dispose(), and a lost GPU context is rebuilt when the browser restores it.
 */

type Mat3 = [number, number, number, number, number, number, number, number, number]

/** Row-major 3×3 multiply. */
function mul(a: Mat3, b: Mat3): Mat3 {
  const r = new Array(9).fill(0) as Mat3
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]
  return r
}

function invert(m: Mat3): Mat3 {
  const [a, b, c, d, e, f, g, h, i] = m
  const A = e * i - f * h
  const B = -(d * i - f * g)
  const C = d * h - e * g
  const det = a * A + b * B + c * C
  if (Math.abs(det) < 1e-12) return [0, 0, 1e6, 0, 0, 1e6, 0, 0, 1] // degenerate (scale 0): everything is "outside"
  const k = 1 / det
  return [A * k, -(b * i - c * h) * k, (b * f - c * e) * k, B * k, (a * i - c * g) * k, -(a * f - c * d) * k, C * k, -(a * h - b * g) * k, (a * e - b * d) * k]
}

/** Row-major → column-major for uniformMatrix3fv. */
const colMajor = (m: Mat3) => new Float32Array([m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]])

/** Sequence pixels (y down) → clip space. */
const projection = (W: number, H: number): Mat3 => [2 / W, 0, -1, 0, -2 / H, 1, 0, 0, 1]

/** Unit quad → the clip's box in sequence pixels. */
function boxMatrix(g: ClipGeometry): Mat3 {
  const c = Math.cos(g.rotation)
  const s = Math.sin(g.rotation)
  const sx = g.scaleX * g.w
  const sy = g.scaleY * g.h
  return [c * sx, -s * sy, g.cx, s * sx, c * sy, g.cy, 0, 0, 1]
}

interface Target {
  tex: WebGLTexture
  fbo: WebGLFramebuffer
  w: number
  h: number
  /** Half-float target (movement fields). */
  float?: boolean
}

interface SourceTexture {
  tex: WebGLTexture
  serial: number
  w: number
  h: number
  lastUsed: number
}

interface CanvasLayerCache {
  key: string
  /** The clip object the texture shows while static; null when its picture changes every frame. */
  clip: Clip | null
  tex: WebGLTexture
  lastUsed: number
}

export interface GLStats {
  /** CPU time of the last frames' render() calls (ms). */
  renderMs: number[]
  uploads: number
}

const COLOR_UNIFORMS = ['u_exposure', 'u_brightness', 'u_contrast', 'u_saturation', 'u_vibrance', 'u_temperature', 'u_tint', 'u_highlights', 'u_shadows', 'u_whites', 'u_blacks', 'u_vignette']

/** Texture units of the layer program's extra inputs (3D and 2D samplers must not share a unit). */
const UNIT_CURVES = 2
const UNIT_LUT = 3

/** Unit quad → the whole target, picture upright (targets are stored bottom-up). */
const FILL: Mat3 = [2, 0, 0, 0, -2, 0, 0, 0, 1]

/** What the layer pass draws. */
interface LayerSource {
  tex: WebGLTexture
  rect: [number, number, number, number]
  premul?: boolean
  /** Frames still loading: draw a neutral placeholder instead. */
  solid?: boolean
  /** The whole picture inside the texture, without the crop. */
  full?: [number, number, number, number]
  /** The texture belongs to this target, to be recycled after drawing. */
  target?: Target
  /** Source seconds of the frame shown, when the decoder tells. */
  time?: number
}

export class GLCompositor implements PreviewRenderer {
  readonly kind = 'webgl2' as const
  private gl: WebGL2RenderingContext
  private layerProg!: Program
  private blurProg!: Program
  private shadowProg!: Program
  private blendProg!: Program
  private copyProg!: Program
  private lookProg!: Program
  private overProg!: Program
  private prepProg!: Program
  private maskProg!: Program
  private lumaProg!: Program
  private flowProg!: Program
  private floatTargets = false
  private presets!: PresetPrograms
  private warmed: Clip[] | null = null
  private luts = new Map<string, { tex: WebGLTexture; lastUsed: number }>()
  private curves = new Map<string, { tex: WebGLTexture; lastUsed: number }>()
  private vao!: WebGLVertexArrayObject
  private sources = new Map<object | string, SourceTexture>()
  private canvasLayers = new Map<string, CanvasLayerCache>()
  private pool: Target[] = []
  private scratch: HTMLCanvasElement = document.createElement('canvas')
  private scratchCtx = this.scratch.getContext('2d')!
  private frame = 0
  private lost = false
  readonly stats: GLStats = { renderMs: [], uploads: 0 }
  /** Called if the GPU context is lost and not restored (the caller falls back to Canvas 2D). */
  onFatal: (reason: string) => void = () => undefined

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance'
    })
    if (!gl) throw new Error('WebGL2 is not available on this GPU/driver')
    this.gl = gl
    this.init()
    canvas.addEventListener('webglcontextlost', this.onLost)
    canvas.addEventListener('webglcontextrestored', this.onRestored)
  }

  private onLost = (e: Event) => {
    e.preventDefault() // allow restoration
    this.lost = true
    this.sources.clear()
    this.canvasLayers.clear()
    this.pool = []
    this.blank = null
    this.luts.clear()
    this.curves.clear()
    setTimeout(() => {
      if (this.lost) this.onFatal('The graphics driver stopped responding and did not recover.')
    }, 3000)
  }

  private onRestored = () => {
    this.lost = false
    try {
      this.init()
    } catch (err) {
      this.onFatal((err as Error).message)
    }
  }

  private init(): void {
    const gl = this.gl
    this.layerProg = compile(gl, LAYER_VS, LAYER_FS)
    this.blurProg = compile(gl, FULL_VS, BLUR_FS)
    this.shadowProg = compile(gl, FULL_VS, SHADOW_FS)
    this.blendProg = compile(gl, FULL_VS, BLEND_FS)
    this.copyProg = compile(gl, FULL_VS, COPY_FS)
    this.lookProg = compile(gl, FULL_VS, LOOK_FS)
    this.overProg = compile(gl, FULL_VS, OVER_FS)
    this.prepProg = compile(gl, PREP_VS, PREP_FS)
    this.maskProg = compile(gl, FULL_VS, MASK_FS)
    this.lumaProg = compile(gl, FULL_VS, LUMA_FS)
    this.flowProg = compile(gl, FULL_VS, FLOW_FS)
    this.floatTargets = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float')
    this.presets = new PresetPrograms(gl)
    this.warmed = null
    gl.useProgram(this.layerProg.prog)
    gl.uniform1i(this.layerProg.u.u_curves, UNIT_CURVES)
    gl.uniform1i(this.layerProg.u.u_lut, UNIT_LUT)
    gl.useProgram(this.lookProg.prog)
    gl.uniform1i(this.lookProg.u.u_lut, UNIT_LUT)
    this.vao = gl.createVertexArray()!
    gl.bindVertexArray(this.vao)
    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.disable(gl.BLEND)
    gl.disable(gl.DEPTH_TEST)
  }

  // ------------------------------------------------------------ resources

  private newTexture(): WebGLTexture {
    const gl = this.gl
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    return tex
  }

  private blank: WebGLTexture | null = null
  private blankTexture(): WebGLTexture {
    if (!this.blank) {
      this.blank = this.newTexture()
      this.gl.texImage2D(this.gl.TEXTURE_2D, 0, this.gl.RGBA, 1, 1, 0, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array(4))
    }
    return this.blank
  }

  private target(w: number, h: number, float = false): Target {
    const i = this.pool.findIndex((t) => t.w === w && t.h === h && !!t.float === float)
    if (i >= 0) return this.pool.splice(i, 1)[0]
    const gl = this.gl
    const tex = this.newTexture()
    if (float) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    return { tex, fbo, w, h, float }
  }

  private recycle(...targets: Target[]): void {
    this.pool.push(...targets)
    // Keep the pool small: targets of sizes no longer used are freed.
    while (this.pool.length > 14) {
      const t = this.pool.shift()!
      this.gl.deleteTexture(t.tex)
      this.gl.deleteFramebuffer(t.fbo)
    }
  }

  private upload(tex: WebGLTexture, source: TexImageSource | RawFrame): void {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    if ('gray' in source && source.gray) {
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, source.width, source.height, 0, gl.RED, gl.UNSIGNED_BYTE, source.data)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4)
    } else if ('data' in source && source.data instanceof Uint8Array) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, source.width, source.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source.data)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource)
    this.stats.uploads++
  }

  /** Texture for a DOM source, uploaded only when its picture changed. */
  private sourceTexture(source: MediaDrawable['source'], serial: number, live: boolean, owner: string): SourceTexture {
    // Elements keep their texture; raw frames come as a new object each time, so they go by clip.
    const key = 'data' in source ? owner : source
    let st = this.sources.get(key)
    if (!st) {
      st = { tex: this.newTexture(), serial: -1, w: 0, h: 0, lastUsed: 0 }
      this.sources.set(key, st)
    }
    if (live || st.serial !== serial) {
      this.upload(st.tex, source)
      st.serial = serial
    }
    st.w = source instanceof HTMLVideoElement ? source.videoWidth : source instanceof HTMLImageElement ? source.naturalWidth : source.width
    st.h = source instanceof HTMLVideoElement ? source.videoHeight : source instanceof HTMLImageElement ? source.naturalHeight : source.height
    st.lastUsed = this.frame
    return st
  }

  /** Drops textures not used for a while (sources of clips no longer on screen). */
  private collect(): void {
    if (this.frame % 120 !== 0) return
    for (const [k, st] of this.sources) {
      if (this.frame - st.lastUsed > 300) {
        this.gl.deleteTexture(st.tex)
        this.sources.delete(k)
      }
    }
    for (const cache of [this.canvasLayers, this.luts, this.curves] as Map<string, { tex: WebGLTexture; lastUsed: number }>[]) {
      for (const [k, c] of cache) {
        if (this.frame - c.lastUsed > 300) {
          this.gl.deleteTexture(c.tex)
          cache.delete(k)
        }
      }
    }
  }

  /** 3D texture of a LUT (half floats, so gradients don't band). */
  private lutTexture(id: string): WebGLTexture | null {
    let hit = this.luts.get(id)
    if (!hit) {
      const lut = lutById(id)
      if (!lut) return null
      const gl = this.gl
      const n = lut.size
      const rgba = new Float32Array(n * n * n * 4)
      for (let i = 0, j = 0; i < lut.data.length; i += 3, j += 4) {
        rgba[j] = lut.data[i]
        rgba[j + 1] = lut.data[i + 1]
        rgba[j + 2] = lut.data[i + 2]
        rgba[j + 3] = 1
      }
      const tex = gl.createTexture()!
      gl.activeTexture(gl.TEXTURE0 + UNIT_LUT)
      gl.bindTexture(gl.TEXTURE_3D, tex)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA16F, n, n, n, 0, gl.RGBA, gl.FLOAT, rgba)
      for (const [k, v] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE]
      ])
        gl.texParameteri(gl.TEXTURE_3D, k, v)
      hit = { tex, lastUsed: this.frame }
      this.luts.set(id, hit)
    }
    hit.lastUsed = this.frame
    return hit.tex
  }

  private bindLut(tex: WebGLTexture | null): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + UNIT_LUT)
    this.gl.bindTexture(this.gl.TEXTURE_3D, tex)
  }

  private curveTexture(table: { key: string; data: Float32Array }): WebGLTexture {
    let hit = this.curves.get(table.key)
    if (!hit) {
      const gl = this.gl
      gl.activeTexture(gl.TEXTURE0 + UNIT_CURVES)
      const tex = this.newTexture()
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, CURVE_SAMPLES, 1, 0, gl.RGBA, gl.FLOAT, table.data)
      hit = { tex, lastUsed: this.frame }
      this.curves.set(table.key, hit)
    }
    hit.lastUsed = this.frame
    return hit.tex
  }

  // ------------------------------------------------------------ passes

  private bindTarget(t: Target | null, w: number, h: number): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, t ? t.fbo : null)
    gl.viewport(0, 0, w, h)
  }

  private draw(): void {
    this.gl.bindVertexArray(this.vao)
    this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4)
  }

  private bindTex(unit: number, tex: WebGLTexture, loc: WebGLUniformLocation | null): void {
    const gl = this.gl
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1i(loc, unit)
  }

  /** Color tab uniforms of the layer program; null = leave the picture as it is. */
  private setColor(clip: Clip | null): void {
    const gl = this.gl
    const u = this.layerProg.u
    const p = clip && takesColor(clip) ? colorParams(clip) : null
    gl.uniform1i(u.u_color, p && !isNeutral(p) ? 1 : 0)
    for (const name of COLOR_UNIFORMS) gl.uniform1f(u[name], p ? p[name.slice(2) as keyof typeof p] : 0)
    const c = p ? clip : null

    const match = c && parseMatch(getStr(c, 'match'))
    gl.uniform1f(u.u_matchAmt, match ? getNum(c, 'matchAmount') / 100 : 0)
    if (match) {
      gl.uniformMatrix3fv(u.u_matchM, false, colMajor(match.m as Mat3))
      gl.uniform3fv(u.u_matchO, match.o)
    }
    const wheels = c && wheelValues(c)
    gl.uniform1i(u.u_wheels, wheels ? 1 : 0)
    if (wheels) {
      gl.uniform3fv(u.u_lift, wheels.lift)
      gl.uniform3fv(u.u_gammaW, wheels.gamma)
      gl.uniform3fv(u.u_gainW, wheels.gain)
    }
    const table = c && curveTable(c)
    gl.uniform1i(u.u_useCurves, table ? 1 : 0)
    this.bindTex(UNIT_CURVES, table ? this.curveTexture(table) : this.blankTexture(), u.u_curves)
    const hsl = c && hslValues(c)
    gl.uniform1i(u.u_useHsl, hsl ? 1 : 0)
    if (hsl) gl.uniform3fv(u.u_hsl, hsl.flat())
    const lutId = c ? getStr(c, 'lut') : ''
    const lut = lutId ? this.lutTexture(lutId) : null
    gl.uniform1f(u.u_lutAmt, c && lut ? getNum(c, 'lutAmount') / 100 : 0)
    this.bindLut(lut)
  }

  private blur(t: Target, sigma: number): void {
    if (sigma < 0.3) return
    const gl = this.gl
    const tmp = this.target(t.w, t.h, t.float)
    gl.useProgram(this.blurProg.prog)
    gl.uniform1f(this.blurProg.u.u_sigma, sigma)
    this.bindTarget(tmp, t.w, t.h)
    this.bindTex(0, t.tex, this.blurProg.u.u_tex)
    gl.uniform2f(this.blurProg.u.u_texel, 1 / t.w, 0)
    this.draw()
    this.bindTarget(t, t.w, t.h)
    this.bindTex(0, tmp.tex, this.blurProg.u.u_tex)
    gl.uniform2f(this.blurProg.u.u_texel, 0, 1 / t.h)
    this.draw()
    this.recycle(tmp)
  }

  /** Runs one full-screen program into a fresh target of the same size as `like`. */
  private pass(program: Program, like: Target, inputs: [string, WebGLTexture][], set?: (u: Program['u']) => void): Target {
    const gl = this.gl
    const out = this.target(like.w, like.h)
    gl.useProgram(program.prog)
    this.bindTarget(out, out.w, out.h)
    inputs.forEach(([name, tex], i) => program.u[name] && this.bindTex(i, tex, program.u[name]))
    set?.(program.u)
    this.draw()
    return out
  }

  /** Runs the clip's effects and filters on its picture. Takes over `t`; returns the result. */
  private runEffects(t: Target, clip: Clip, local: number): Target {
    const gl = this.gl
    let cur = t
    for (const { fx, module } of activeEffects(clip)) {
      if (module.kind === 'filter') {
        const lut = this.lutTexture(`filter:${module.id}`)
        const amount = filterAmount(clip, module.id)
        if (!lut || amount <= 0) continue
        this.bindLut(lut)
        const out = this.pass(this.lookProg, cur, [['u_tex', cur.tex]], (u) => gl.uniform1f(u.u_amount, amount))
        this.recycle(cur)
        cur = out
        continue
      }
      const program = this.presets.get(module)
      if (!program) continue
      const values = paramUniforms(clip, 'fx', fx.presetId, module.params)
      let prev = cur
      for (let i = 0; i < (module.passes ?? 1); i++) {
        const out = this.pass(program, cur, [['u_tex', prev.tex], ['u_orig', cur.tex]], (u) => {
          gl.uniform2f(u.u_res, cur.w, cur.h)
          gl.uniform1f(u.u_time, local)
          gl.uniform1f(u.u_progress, Math.min(1, Math.max(0, local / clip.duration)))
          gl.uniform1i(u.u_pass, i)
          setParams(gl, program, values)
        })
        if (prev !== cur) this.recycle(prev)
        prev = out
      }
      this.recycle(cur)
      cur = prev
    }
    return cur
  }

  /** Composites `layer` onto `dst` into a fresh target; returns it (dst goes back to the pool). */
  private blend(dst: Target, layer: Target, mode: number, opacity: number): Target {
    const gl = this.gl
    const out = this.target(dst.w, dst.h)
    gl.useProgram(this.blendProg.prog)
    this.bindTarget(out, out.w, out.h)
    this.bindTex(0, dst.tex, this.blendProg.u.u_dst)
    this.bindTex(1, layer.tex, this.blendProg.u.u_src)
    gl.uniform1i(this.blendProg.u.u_mode, mode)
    gl.uniform1f(this.blendProg.u.u_opacity, opacity)
    this.draw()
    this.recycle(dst)
    return out
  }

  /** The layer pass: `src` through `matrix` into `dst` (cleared first), graded with `grade`'s Color tab. */
  private drawSource(dst: Target, src: LayerSource, matrix: Mat3, box: Mat3, aa: boolean, grade: Clip | null): void {
    const gl = this.gl
    const u = this.layerProg.u
    this.bindTarget(dst, dst.w, dst.h)
    gl.clearColor(0, 0, 0, 0)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(this.layerProg.prog)
    this.setColor(src.solid ? null : grade)
    gl.uniform1i(u.u_solid, src.solid ? 1 : 0)
    if (src.solid) gl.uniform4f(u.u_solidColor, 0x16 / 255, 0x17 / 255, 0x1a / 255, 1)
    gl.uniform1i(u.u_premul, src.premul ? 1 : 0)
    gl.uniform1i(u.u_aa, aa ? 1 : 0)
    gl.uniform4f(u.u_srcRect, ...src.rect)
    gl.uniformMatrix3fv(u.u_matrix, false, colMajor(matrix))
    gl.uniformMatrix3fv(u.u_boxInv, false, colMajor(invert(box)))
    this.bindTex(0, src.tex, u.u_src)
    this.draw()
  }

  /** The texture (and the part of it) showing a media clip's picture at `t`; null when there is nothing to draw. */
  private mediaSource(clip: Clip, g: ClipGeometry, t: number, opts: FrameOptions, k: number): LayerSource | null {
    const c = g.src
    const fullW = g.w / c.w
    const fullH = g.h / c.h
    if (!isMediaLayer(clip)) {
      // Stock backgrounds and empty places: drawn with Canvas 2D at the size they are shown.
      const w = Math.max(1, Math.round(fullW * k))
      const h = Math.max(1, Math.round(fullH * k))
      const tex = this.canvasTexture(clip, `pic|${w}x${h}`, isStillPicture(clip), w, h, (ctx) => {
        ctx.setTransform(w / fullW, 0, 0, h / fullH, w / 2, h / 2)
        drawPicture(ctx, clip, t - clip.start, fullW, fullH)
      })
      return { tex, rect: [c.x, c.y, c.w, c.h], full: [0, 0, 1, 1] }
    }
    const asset = assetOf(clip)!
    if (asset.compound) {
      // A compound clip: its own timeline, rendered with transparency.
      const inner = nestedFrame(clip, asset.compound, t, opts)
      const res = asset.compound.resolution
      const kk = Math.min(1, (fullW * k * Math.max(Math.abs(g.scaleX), Math.abs(g.scaleY))) / res.width)
      // Halving steps, so a zoom doesn't reallocate targets on every frame.
      const step = [0.125, 0.25, 0.5].find((x) => x >= kk) ?? 1
      const target = this.composite(inner.seq, inner.t, inner.opts, Math.max(2, Math.round(res.width * step)), Math.max(2, Math.round(res.height * step)), false, true)
      return { tex: target.tex, rect: [c.x, 1 - c.y, c.w, -c.h], full: [0, 1, 1, -1], premul: true, target }
    }
    const d = mediaDrawable(clip, asset, t, opts, fullW / fullH)
    // Still loading: a placeholder. The sampler still needs a texture that is not the render
    // target (WebGL rejects feedback loops even if unused).
    if (!d) return { tex: this.blankTexture(), rect: [0, 0, 1, 1], solid: true }
    const st = this.sourceTexture(d.source, d.serial, d.live, clip.id)
    if (st.w === 0 || st.h === 0) return null
    // The crop selects a sub-rectangle of the drawable.
    return {
      tex: st.tex,
      rect: [(d.sx + c.x * d.sw) / st.w, (d.sy + c.y * d.sh) / st.h, (c.w * d.sw) / st.w, (c.h * d.sh) / st.h],
      full: [d.sx / st.w, d.sy / st.h, d.sw / st.w, d.sh / st.h],
      time: d.time
    }
  }

  /** Size of the target a clip's effects run in: the size it is shown at, in steps so zooming doesn't reallocate every frame. */
  private pictureSize(g: ClipGeometry, k: number): [number, number] {
    const scale = Math.max(Math.abs(g.scaleX), Math.abs(g.scaleY))
    const step = [0.25, 0.5, 0.75, 1, 1.5].find((s) => s >= scale) ?? 2
    const fit = Math.min(1, 4096 / (Math.max(g.w, g.h) * k * step))
    return [Math.max(2, Math.round(g.w * k * step * fit)), Math.max(2, Math.round(g.h * k * step * fit))]
  }

  /** Draws one clip with its colour and effects into a frame-sized transparent target (owned by the caller). */
  private renderClip(clip: Clip, seq: Sequence, t: number, opts: FrameOptions, w: number, h: number, plain: boolean): Target | null {
    const { width: W, height: H } = seq.resolution
    const P = projection(W, H)
    const local = t - clip.start
    const uncropped = opts.uncropId === clip.id
    const effects = !plain && activeEffects(clip).length > 0
    const layer = this.target(w, h)

    if (takesColor(clip)) {
      const g = clipGeometry(clip, seq, uncropped)
      const src = this.mediaSource(clip, g, t, opts, w / W)
      if (!src) {
        this.recycle(layer)
        return null
      }
      const box = mul(P, boxMatrix(g))
      const showAlpha = opts.matteId === clip.id
      const grade = plain || showAlpha ? null : clip
      let from = src
      const prep = src.solid ? null : prepOf(clip, assetOf(clip), t, opts, seq, src.time)
      if (prep) {
        const ready = this.runPrep(prep, src, clip, g, t, opts, w / W, showAlpha)
        if (src.target) this.recycle(src.target)
        from = { tex: ready.tex, rect: [0, 1, 1, -1], premul: true, target: ready }
      }
      if (!effects || src.solid || showAlpha) this.drawSource(layer, from, box, box, true, grade)
      else {
        let picture = this.target(...this.pictureSize(g, w / W))
        this.drawSource(picture, from, FILL, FILL, false, grade)
        picture = this.runEffects(picture, clip, local)
        // Our targets are bottom-up: read the picture flipped.
        this.drawSource(layer, { tex: picture.tex, rect: [0, 1, 1, -1], premul: true }, box, box, true, null)
        this.recycle(picture)
      }
      if (from.target) this.recycle(from.target)
      return this.maskLayer(layer, clip, seq, opts)
    }

    // Titles and stickers: drawn with Canvas 2D at output size, then placed full-frame.
    const isStatic = clip.kind === 'title' && !titleAnimating(clip, local)
    const tex = this.canvasTexture(clip, `${w}x${h}|${W}x${H}`, isStatic, w, h, (ctx) => {
      ctx.setTransform(w / W, 0, 0, h / H, 0, 0)
      drawCanvasLayer(ctx, clip, seq, t, uncropped)
    })
    this.drawSource(layer, { tex, rect: [0, 0, 1, 1] }, FILL, FILL, false, null)
    return this.maskLayer(effects ? this.runEffects(layer, clip, local) : layer, clip, seq, opts)
  }

  /** The picture tools that work on the source: result is the cropped picture, at the size it is shown. Takes nothing over. */
  private runPrep(prep: Prep, src: LayerSource, clip: Clip, g: ClipGeometry, t: number, opts: FrameOptions, k: number, showAlpha: boolean): Target {
    const gl = this.gl
    const whole = { ...g, w: g.w / g.src.w, h: g.h / g.src.h, src: { x: 0, y: 0, w: 1, h: 1 } }
    const next = prep.next && this.mediaSource(prep.next.clip, whole, t, opts, k)
    let mix = 0
    let flow: Target | null = null
    if (next && !next.solid && prep.next) {
      // Weigh the two pictures by the frames the decoders really show (they can be a little early or late).
      const { target, fps } = prep.next
      const a = src.time === undefined ? Math.floor(target + 1e-6) : Math.round(src.time * fps)
      const b = next.time === undefined ? a + 1 : Math.round(next.time * fps)
      mix = b === a ? 0 : Math.min(1, Math.max(0, (target - a) / (b - a)))
      if (mix > 0.02 && prep.next.flow && this.floatTargets) flow = this.flowBetween(src, next)
    }
    const out = this.target(...this.pictureSize(g, k))
    const p = this.prepProg
    const u = p.u
    gl.useProgram(p.prog)
    this.bindTarget(out, out.w, out.h)
    this.bindTex(0, src.tex, u.u_src)
    gl.uniform4f(u.u_rect, ...src.full!)
    gl.uniform1i(u.u_premul, src.premul ? 1 : 0)
    gl.uniform4f(u.u_crop, g.src.x, g.src.y, g.src.w, g.src.h)
    gl.uniform1f(u.u_aspect, whole.w / whole.h)
    this.bindTex(1, next ? next.tex : this.blankTexture(), u.u_next)
    gl.uniform4f(u.u_nextRect, ...(next?.full ?? [0, 0, 1, 1] as [number, number, number, number]))
    gl.uniform1f(u.u_mix, mix > 0.02 ? mix : 0)
    this.bindTex(4, flow ? flow.tex : this.blankTexture(), u.u_flow)
    gl.uniform1i(u.u_useFlow, flow ? 1 : 0)
    const s = prep.stab
    gl.uniform1i(u.u_stab, s ? 1 : 0)
    if (s) gl.uniform4f(u.u_stabM, (Math.cos(s.rot) * s.scale) / s.zoom, (Math.sin(s.rot) * s.scale) / s.zoom, s.dx, s.dy)
    gl.uniform2f(u.u_lens, prep.lens?.[0] ?? 0, prep.lens?.[1] ?? 0)
    const matte = prep.matte && this.sourceTexture(prep.matte.source, prep.matte.serial, prep.matte.live, `${clip.id}~matte`)
    gl.uniform1i(u.u_useMatte, matte ? 1 : 0)
    this.bindTex(5, matte ? matte.tex : this.blankTexture(), u.u_matte)
    if (prep.matte) {
      gl.uniform2f(u.u_matteEdge, prep.matte.edge, prep.matte.soft)
      gl.uniform1i(u.u_matteInvert, prep.matte.invert ? 1 : 0)
    }
    gl.uniform1i(u.u_key, prep.key ? 1 : 0)
    if (prep.key) {
      gl.uniform2f(u.u_keyC, prep.key.cb, prep.key.cr)
      gl.uniform3f(u.u_keyP, prep.key.inner, prep.key.soft, prep.key.spill)
    }
    gl.uniform1f(u.u_enhAmt, prep.enhance?.amount ?? 0)
    if (prep.enhance) {
      gl.uniform3fv(u.u_enhLo, prep.enhance.lo)
      gl.uniform3fv(u.u_enhHi, prep.enhance.hi)
      gl.uniform2f(u.u_enhGS, prep.enhance.gamma, prep.enhance.sat)
    }
    gl.uniform1i(u.u_showAlpha, showAlpha ? 1 : 0)
    this.draw()
    if (flow) this.recycle(flow)
    if (next?.target) this.recycle(next.target)
    return out
  }

  /** How things move from one frame to the next, as fractions of the picture (coarse, then refined). */
  private flowBetween(a: LayerSource, b: LayerSource): Target {
    const gl = this.gl
    const luma = (s: LayerSource, w: number, h: number) => {
      const out = this.target(w, h)
      gl.useProgram(this.lumaProg.prog)
      this.bindTarget(out, w, h)
      this.bindTex(0, s.tex, this.lumaProg.u.u_src)
      gl.uniform4f(this.lumaProg.u.u_rect, ...s.full!)
      gl.uniform2f(this.lumaProg.u.u_texel, 1 / w, 1 / h)
      this.draw()
      return out
    }
    let base: Target | null = null
    for (const [w, h, reach] of [[64, 36, 6], [256, 144, 3]] as const) {
      const la = luma(a, w, h)
      const lb = luma(b, w, h)
      const out = this.target(w, h, true)
      const u = this.flowProg.u
      gl.useProgram(this.flowProg.prog)
      this.bindTarget(out, w, h)
      this.bindTex(0, la.tex, u.u_a)
      this.bindTex(1, lb.tex, u.u_b)
      this.bindTex(4, base ? base.tex : this.blankTexture(), u.u_base)
      gl.uniform1i(u.u_hasBase, base ? 1 : 0)
      gl.uniform2f(u.u_texel, 1 / w, 1 / h)
      gl.uniform1i(u.u_reach, reach)
      this.draw()
      this.recycle(la, lb, ...(base ? [base] : []))
      base = out
      this.blur(out, w === 64 ? 0.8 : 1.6)
    }
    return base!
  }

  /** Cuts the placed layer with the clip's mask. Takes over `layer`; returns the result. */
  private maskLayer(layer: Target, clip: Clip, seq: Sequence, opts: FrameOptions): Target {
    if (opts.uncropId === clip.id) return layer
    const g = clipGeometry(clip, seq, true)
    const pts = maskOutline(clip, g.w, g.h)
    if (!pts) return layer
    const gl = this.gl
    const n = Math.min(MAX_MASK_POINTS, pts.length)
    const flat = new Float32Array(MAX_MASK_POINTS * 2)
    for (let i = 0; i < n; i++) flat.set(pts[i], i * 2)
    const inv = invert(mul(projection(seq.resolution.width, seq.resolution.height), boxMatrix(g)))
    const out = this.pass(this.maskProg, layer, [['u_tex', layer.tex]], (u) => {
      gl.uniformMatrix3fv(u.u_boxInv, false, colMajor(inv))
      gl.uniform2f(u.u_box, g.w, g.h)
      gl.uniform2fv(u.u_pts, flat)
      gl.uniform1i(u.u_n, n)
      gl.uniform1f(u.u_feather, maskFeather(clip, g.w, g.h))
      gl.uniform1i(u.u_invert, getBool(clip, 'maskInvert') ? 1 : 0)
    })
    this.recycle(layer)
    return out
  }

  /** The clip's blurred drop shadow, or null when it has none. */
  private shadowOf(layer: Target, clip: Clip, k: number): Target | null {
    if (!getBool(clip, 'dropShadow')) return null
    const gl = this.gl
    const d = getNum(clip, 'shadowDistance') * k
    const shadow = this.pass(this.shadowProg, layer, [['u_tex', layer.tex]], (u) => {
      // Targets are stored bottom-up: a shadow offset downwards on screen is −y in uv.
      gl.uniform2f(u.u_offset, d / layer.w, -d / layer.h)
      gl.uniform1f(u.u_opacity, getNum(clip, 'shadowOpacity') / 100)
    })
    // Canvas shadowBlur is twice the Gaussian standard deviation.
    this.blur(shadow, (getNum(clip, 'shadowBlur') * k) / 2)
    return shadow
  }

  /** A clip ready to be mixed by a transition: effects, shadow and opacity included. */
  private renderWhole(clip: Clip | undefined, seq: Sequence, t: number, opts: FrameOptions, w: number, h: number, plain: boolean): Target {
    const gl = this.gl
    const layer = clip && this.renderClip(clip, seq, t, opts, w, h, plain)
    if (!clip || !layer) {
      const empty = this.target(w, h)
      this.bindTarget(empty, w, h)
      gl.clearColor(0, 0, 0, 0)
      gl.clear(gl.COLOR_BUFFER_BIT)
      return empty
    }
    const shadow = this.shadowOf(layer, clip, w / seq.resolution.width)
    const opacity = clipOpacity(clip)
    if (!shadow && opacity >= 1) return layer
    const out = this.pass(this.overProg, layer, [['u_bottom', shadow ? shadow.tex : this.blankTexture()], ['u_top', layer.tex]], (u) => gl.uniform1f(u.u_opacity, opacity))
    this.recycle(layer, ...(shadow ? [shadow] : []))
    return out
  }

  /** Both pictures of a transition, mixed. */
  private renderTransition(tr: ActiveTransition, clip: Clip, seq: Sequence, t: number, opts: FrameOptions, w: number, h: number, plain: boolean): Target {
    const gl = this.gl
    const from = this.renderWhole(tr.beforeCut ? clip : tr.from && animatedClip(tr.from, seq, t), seq, t, opts, w, h, plain)
    const to = this.renderWhole(tr.beforeCut ? animatedClip(tr.to, seq, t) : clip, seq, t, opts, w, h, plain)
    const dissolve = TRANSITIONS.get('cross-dissolve')!
    const module = this.presets.get(tr.module) ? tr.module : dissolve
    const program = this.presets.get(module)
    if (!program) {
      this.recycle(from)
      return to
    }
    const out = this.pass(program, to, [['u_from', from.tex], ['u_to', to.tex]], (u) => {
      gl.uniform2f(u.u_res, w, h)
      gl.uniform1f(u.u_time, tr.local)
      gl.uniform1f(u.u_p, tr.p)
      setParams(gl, program, paramUniforms(tr.to, 'tr', module.id, module.params))
    })
    this.recycle(from, to)
    return out
  }

  /** A Canvas 2D drawing as a texture, kept while the clip is static. */
  private canvasTexture(clip: Clip, key: string, isStatic: boolean, w: number, h: number, paint: (ctx: CanvasRenderingContext2D) => void): WebGLTexture {
    let cached = this.canvasLayers.get(clip.id)
    if (cached && isStatic && cached.clip === clip && cached.key === key) {
      cached.lastUsed = this.frame
      return cached.tex
    }
    if (this.scratch.width !== w || this.scratch.height !== h) {
      this.scratch.width = w
      this.scratch.height = h
    }
    const ctx = this.scratchCtx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.clearRect(0, 0, w, h)
    ctx.save()
    paint(ctx)
    ctx.restore()
    if (!cached) {
      cached = { key, clip, tex: this.newTexture(), lastUsed: this.frame }
      this.canvasLayers.set(clip.id, cached)
    }
    this.upload(cached.tex, this.scratch)
    cached.key = key
    cached.clip = isStatic ? clip : null
    cached.lastUsed = this.frame
    return cached.tex
  }

  /** Compiles the shaders of every preset on the timeline ahead of time, so reaching one doesn't stall playback. */
  private warm(seq: Sequence): void {
    if (this.warmed === seq.clips) return
    this.warmed = seq.clips
    for (const c of seq.clips) {
      for (const fx of c.effects) {
        const m = effectOrFilter(fx.presetId)
        if (m?.kind === 'effect') this.presets.warm(m)
      }
      const tr = c.transitionIn && TRANSITIONS.get(c.transitionIn.presetId)
      if (tr) this.presets.warm(tr)
    }
  }

  /** Composites the frame into a target of size w×h and returns it (caller recycles it). `plain` leaves out colour and effects. */
  private composite(seq: Sequence, t: number, opts: FrameOptions, w: number, h: number, plain = false, nested = false): Target {
    const gl = this.gl
    setMediaLibrary(opts.media)
    if (!nested) this.warm(seq)
    const k = w / seq.resolution.width
    let acc = this.target(w, h)
    this.bindTarget(acc, w, h)
    // A compound clip keeps its transparency; the project's background is black.
    gl.clearColor(0, 0, 0, nested ? 0 : 1)
    gl.clear(gl.COLOR_BUFFER_BIT)

    for (const clip of visibleClipsAt(seq, t, opts.hideId).reverse()) {
      const mode = BLEND_MODE_INDEX[getStr(clip, 'blendMode')] ?? 0
      const tr = transitionAt(seq, clip, t)
      if (tr) {
        const mixed = this.renderTransition(tr, clip, seq, t, opts, w, h, plain)
        acc = this.blend(acc, mixed, mode, 1)
        this.recycle(mixed)
        continue
      }
      const alpha = clipOpacity(clip)
      if (alpha <= 0) continue
      const layer = this.renderClip(clip, seq, t, opts, w, h, plain)
      if (!layer) continue
      const shadow = this.shadowOf(layer, clip, k)
      if (shadow) {
        acc = this.blend(acc, shadow, 0, alpha)
        this.recycle(shadow)
      }
      acc = this.blend(acc, layer, mode, alpha)
      this.recycle(layer)
    }
    return acc
  }

  // ------------------------------------------------------------ public API

  render(seq: Sequence, t: number, opts: FrameOptions): void {
    if (this.lost || this.gl.isContextLost()) return
    const t0 = performance.now()
    this.frame++
    const w = this.canvas.width
    const h = this.canvas.height
    const acc = this.composite(seq, t, opts, w, h)
    const gl = this.gl
    const show = (target: Target) => {
      gl.useProgram(this.copyProg.prog)
      this.bindTarget(null, w, h)
      this.bindTex(0, target.tex, this.copyProg.u.u_tex)
      this.draw()
    }
    show(acc)
    this.recycle(acc)
    if (opts.compare != null) {
      // Before/after: the left part shows the frame without colour and effects.
      const before = this.composite(seq, t, opts, w, h, true)
      gl.enable(gl.SCISSOR_TEST)
      gl.scissor(0, 0, Math.round(w * opts.compare), h)
      show(before)
      gl.disable(gl.SCISSOR_TEST)
      this.recycle(before)
    }
    this.collect()
    this.stats.renderMs.push(performance.now() - t0)
    if (this.stats.renderMs.length > 300) this.stats.renderMs.shift()
  }

  private readback: Readback | null = null

  /** Draws a frame for the export and starts copying it back; the returned function waits for the pixels. */
  beginFrame(seq: Sequence, t: number, opts: FrameOptions, width: number, height: number, pixels: ExportPixels): () => Promise<ArrayBuffer> {
    if (this.lost || this.gl.isContextLost()) throw new Error('The graphics driver stopped responding')
    const max = this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number
    if (Math.max(width, height) > max) throw new Error(`This graphics card can draw at most ${max} pixels in width or height`)
    this.frame++
    const r = this.readback
    if (!r || r.width !== width || r.height !== height || r.pixels !== pixels) {
      r?.dispose()
      this.readback = new Readback(this.gl, width, height, pixels)
    }
    const acc = this.composite(seq, t, opts, width, height)
    const read = this.readback!.start(acc.tex, () => this.draw())
    this.recycle(acc)
    this.collect()
    return read
  }

  capture(seq: Sequence, t: number, opts: FrameOptions, width: number, height: number): HTMLCanvasElement {
    if (this.lost || this.gl.isContextLost()) throw new Error('The graphics context is not available')
    const gl = this.gl
    this.frame++
    const acc = this.composite(seq, t, { ...opts, still: true }, width, height)
    const pixels = new Uint8ClampedArray(width * height * 4)
    this.bindTarget(acc, width, height)
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    this.recycle(acc)
    // Targets are bottom-up: flip rows into a top-down image.
    const out = document.createElement('canvas')
    out.width = width
    out.height = height
    const img = new ImageData(width, height)
    const row = width * 4
    for (let y = 0; y < height; y++) img.data.set(pixels.subarray((height - 1 - y) * row, (height - y) * row), y * row)
    out.getContext('2d')!.putImageData(img, 0, 0)
    // Free targets made at the capture size.
    this.pool = this.pool.filter((p) => {
      if (p.w === width && p.h === height && (width !== this.canvas.width || height !== this.canvas.height)) {
        gl.deleteTexture(p.tex)
        gl.deleteFramebuffer(p.fbo)
        return false
      }
      return true
    })
    return out
  }

  dispose(): void {
    const gl = this.gl
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    this.canvas.removeEventListener('webglcontextrestored', this.onRestored)
    if (!gl.isContextLost()) {
      for (const st of this.sources.values()) gl.deleteTexture(st.tex)
      for (const c of this.canvasLayers.values()) gl.deleteTexture(c.tex)
      if (this.blank) gl.deleteTexture(this.blank)
      for (const t of this.pool) {
        gl.deleteTexture(t.tex)
        gl.deleteFramebuffer(t.fbo)
      }
      for (const c of [...this.luts.values(), ...this.curves.values()]) gl.deleteTexture(c.tex)
      for (const p of [this.layerProg, this.blurProg, this.shadowProg, this.blendProg, this.copyProg, this.lookProg, this.overProg, this.prepProg, this.maskProg, this.lumaProg, this.flowProg]) gl.deleteProgram(p.prog)
      this.presets.dispose()
      this.readback?.dispose()
    }
    this.sources.clear()
    this.canvasLayers.clear()
    this.pool = []
    // Give the context back now instead of waiting for GC (browsers cap live contexts).
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
}
