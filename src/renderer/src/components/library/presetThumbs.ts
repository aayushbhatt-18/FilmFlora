import { useEffect, useRef, type RefObject } from 'react'
import { defaultUniforms } from '@engine/effects/applied'
import { EFFECTS, FILTERS, TRANSITIONS } from '@engine/effects/registry'
import type { PresetModule } from '@engine/effects/types'
import { bakeGrade } from '@engine/looks/grade'
import { compile, PresetPrograms, setParams, type Program } from '@renderer/components/preview/gl/programs'
import { COPY_FS, FULL_VS, LOOK_FS } from '@renderer/components/preview/gl/shaders'

/**
 * Library card previews rendered with the real shaders, so a card shows what
 * the preset does. One small WebGL context is shared by every card; shaders
 * compile in the background and cards appear as theirs is ready.
 */

const W = 240
const H = 135

/** Two original sample scenes: a mountain sunset and a harbour at dusk. */
function drawScene(ctx: CanvasRenderingContext2D, which: 0 | 1): void {
  const g = ctx.createLinearGradient(0, 0, 0, H)
  const stops = which === 0 ? ['#2f6fb2', '#8fc1e0', '#f6c98b'] : ['#1a2450', '#70427e', '#f08a5d']
  stops.forEach((c, i) => g.addColorStop(i / 2, c))
  ctx.fillStyle = g
  ctx.fillRect(0, 0, W, H)
  const hills = (color: string, base: number, amp: number, f: number, ph: number) => {
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, H)
    for (let x = 0; x <= W; x += 4) ctx.lineTo(x, base - amp * Math.abs(Math.sin((x / W) * f + ph)) - 4 * Math.sin((x / W) * f * 3.1))
    ctx.lineTo(W, H)
    ctx.fill()
  }
  if (which === 0) {
    ctx.fillStyle = '#fff3cf'
    ctx.beginPath()
    ctx.arc(172, 48, 15, 0, 7)
    ctx.fill()
    hills('#4f6f8f', 96, 42, 5, 0.4)
    hills('#2f5a4a', 112, 26, 7, 1.7)
    // A red tent gives colour effects something to work on.
    ctx.fillStyle = '#e2533b'
    ctx.beginPath()
    ctx.moveTo(58, 118)
    ctx.lineTo(80, 88)
    ctx.lineTo(102, 118)
    ctx.fill()
    ctx.fillStyle = '#7b2418'
    ctx.beginPath()
    ctx.moveTo(74, 118)
    ctx.lineTo(80, 94)
    ctx.lineTo(86, 118)
    ctx.fill()
    hills('#1f3d2c', 126, 8, 9, 0)
  } else {
    for (let i = 0; i < 11; i++) {
      const h = 30 + ((i * 37) % 48)
      ctx.fillStyle = i % 2 ? '#20274a' : '#2b3160'
      ctx.fillRect(i * 22, 104 - h, 20, h)
      ctx.fillStyle = '#ffd98a'
      for (let y = 0; y < h - 8; y += 9) if ((i * 7 + y) % 4 !== 0) ctx.fillRect(i * 22 + 4 + ((y * 3) % 9), 104 - h + 5 + y, 3, 4)
    }
    const water = ctx.createLinearGradient(0, 104, 0, H)
    water.addColorStop(0, '#7d4a78')
    water.addColorStop(1, '#141a38')
    ctx.fillStyle = water
    ctx.fillRect(0, 104, W, H - 104)
    ctx.fillStyle = 'rgba(255,200,140,0.5)'
    for (let i = 0; i < 26; i++) ctx.fillRect((i * 53) % W, 106 + ((i * 17) % 27), 12, 1)
  }
}

interface Target {
  tex: WebGLTexture
  fbo: WebGLFramebuffer
}

class ThumbRenderer {
  private canvas = document.createElement('canvas')
  private gl: WebGL2RenderingContext
  private presets: PresetPrograms
  private look: Program
  private copy: Program
  private scenes: WebGLTexture[]
  private targets: Target[]
  private luts = new Map<string, WebGLTexture>()

  constructor() {
    this.canvas.width = W
    this.canvas.height = H
    const gl = this.canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, preserveDrawingBuffer: true })
    if (!gl) throw new Error('WebGL2 is not available')
    this.gl = gl
    this.presets = new PresetPrograms(gl)
    this.look = compile(gl, FULL_VS, LOOK_FS)
    this.copy = compile(gl, FULL_VS, COPY_FS)
    gl.bindVertexArray(gl.createVertexArray())
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
    gl.viewport(0, 0, W, H)
    const scratch = document.createElement('canvas')
    scratch.width = W
    scratch.height = H
    const ctx = scratch.getContext('2d')!
    this.scenes = ([0, 1] as const).map((i) => {
      drawScene(ctx, i)
      const tex = this.texture()
      // Stored bottom-up like the compositor's own targets.
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, scratch)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      return tex
    })
    this.targets = [0, 1].map(() => {
      const tex = this.texture()
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      const fbo = gl.createFramebuffer()!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
      return { tex, fbo }
    })
  }

  get lost(): boolean {
    return this.gl.isContextLost()
  }

  private texture(): WebGLTexture {
    const gl = this.gl
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
      [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v)
    return tex
  }

  private lut(m: Extract<PresetModule, { kind: 'filter' }>): WebGLTexture {
    let tex = this.luts.get(m.id)
    if (!tex) {
      const gl = this.gl
      const { size: n, data } = bakeGrade(m.grade, 17)
      const bytes = new Uint8Array(n * n * n * 4)
      for (let i = 0, j = 0; i < data.length; i += 3, j += 4) bytes.set([data[i] * 255, data[i + 1] * 255, data[i + 2] * 255, 255], j)
      tex = gl.createTexture()!
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(gl.TEXTURE_3D, tex)
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, n, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
      for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T, gl.TEXTURE_WRAP_R]) gl.texParameteri(gl.TEXTURE_3D, k, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      this.luts.set(m.id, tex)
    }
    return tex
  }

  /** Starts compiling; returns true when drawing won't block. */
  prepare(m: PresetModule): boolean {
    if (m.kind === 'filter') return true
    this.presets.warm(m)
    return this.presets.ready(m)
  }

  private run(p: Program, out: Target | null, textures: [string, WebGLTexture][], set: () => void): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, out?.fbo ?? null)
    gl.useProgram(p.prog)
    textures.forEach(([name, tex], i) => {
      if (!p.u[name]) return
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.uniform1i(p.u[name], i)
    })
    set()
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
  }

  /** Draws a preset into a card. `at` is clip seconds for effects, progress for transitions. */
  draw(m: PresetModule, at: number, ctx: CanvasRenderingContext2D): void {
    const gl = this.gl
    const [a, b] = this.scenes
    if (m.kind === 'filter') {
      const lut = this.lut(m)
      gl.activeTexture(gl.TEXTURE3)
      gl.bindTexture(gl.TEXTURE_3D, lut)
      this.run(this.look, null, [['u_tex', a]], () => {
        gl.uniform1i(this.look.u.u_lut, 3)
        gl.uniform1f(this.look.u.u_amount, 1)
      })
    } else {
      const p = this.presets.get(m)
      if (!p) this.run(this.copy, null, [['u_tex', a]], () => undefined)
      else if (m.kind === 'transition') {
        this.run(p, null, [['u_from', a], ['u_to', b]], () => {
          gl.uniform2f(p.u.u_res, W, H)
          gl.uniform1f(p.u.u_time, at)
          gl.uniform1f(p.u.u_p, at)
          setParams(gl, p, defaultUniforms(m.params))
        })
      } else {
        const passes = m.passes ?? 1
        for (let i = 0; i < passes; i++) {
          this.run(p, i === passes - 1 ? null : this.targets[i % 2], [['u_tex', i === 0 ? a : this.targets[(i + 1) % 2].tex], ['u_orig', a]], () => {
            gl.uniform2f(p.u.u_res, W, H)
            gl.uniform1f(p.u.u_time, at)
            gl.uniform1f(p.u.u_progress, 0.5)
            gl.uniform1i(p.u.u_pass, i)
            setParams(gl, p, defaultUniforms(m.params))
          })
        }
      }
    }
    ctx.drawImage(this.canvas, 0, 0)
  }
}

let renderer: ThumbRenderer | null | undefined
function thumbs(): ThumbRenderer | null {
  if (renderer?.lost) renderer = undefined
  if (renderer === undefined) {
    try {
      renderer = new ThumbRenderer()
    } catch {
      renderer = null // no WebGL2: cards fall back to a plain picture
    }
  }
  return renderer
}

const queue = new Set<() => boolean>()
let timer = 0
/** Retries waiting cards a few at a time until their shaders are ready. */
function pump(): void {
  timer = 0
  const until = performance.now() + 6
  for (const job of queue) {
    if (job()) queue.delete(job)
    if (performance.now() > until) break
  }
  if (queue.size) timer = window.setTimeout(pump, 24)
}

const modules = (kind: string) => (kind === 'transition' ? TRANSITIONS : kind === 'filter' ? FILTERS : EFFECTS) as Map<string, PresetModule>

/** Keeps a card's canvas showing its preset, animated while `hovered`. */
export function usePresetThumb(kind: string, presetId: string | undefined, hovered: boolean): RefObject<HTMLCanvasElement> {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const m = presetId ? modules(kind).get(presetId) : undefined
    const ctx = ref.current?.getContext('2d')
    if (!m || !ctx) return
    if (!hovered || m.kind === 'filter') {
      const rest = m.kind === 'transition' ? m.thumbnail.progress : m.kind === 'effect' ? m.thumbnail.time : 0
      const job = () => {
        const r = thumbs()
        if (!r) return true
        if (!r.prepare(m)) return false
        r.draw(m, rest, ctx)
        return true
      }
      queue.add(job)
      timer ||= window.setTimeout(pump, 0)
      return () => void queue.delete(job)
    }
    const t0 = performance.now()
    let raf = 0
    const tick = () => {
      const t = (performance.now() - t0) / 1000
      const r = thumbs()
      if (!r) return
      // Transitions run for 1.2 s with a short rest at each end.
      if (r.prepare(m)) r.draw(m, m.kind === 'transition' ? Math.min(1, Math.max(0, ((t % 1.8) - 0.3) / 1.2)) : t, ctx)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [kind, presetId, hovered])
  return ref
}

export const THUMB_SIZE = { width: W, height: H }
