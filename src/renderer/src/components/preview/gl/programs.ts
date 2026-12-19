import type { UniformValues } from '@engine/effects/applied'
import { effectShader, transitionShader } from '@engine/effects/glsl'
import type { EffectModule, TransitionModule } from '@engine/effects/types'
import { FULL_VS } from './shaders'

/** Shader programs: compiling, caching and setting uniforms. */

export interface Program {
  prog: WebGLProgram
  u: Record<string, WebGLUniformLocation | null>
}

/** Starts compiling without waiting (drivers compile in the background until a status is asked for). */
function begin(gl: WebGL2RenderingContext, vs: string, fs: string): { prog: WebGLProgram; shaders: WebGLShader[] } {
  const make = (type: number, src: string) => {
    const sh = gl.createShader(type)!
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    return sh
  }
  const shaders = [make(gl.VERTEX_SHADER, vs), make(gl.FRAGMENT_SHADER, fs)]
  const prog = gl.createProgram()!
  shaders.forEach((s) => gl.attachShader(prog, s))
  gl.bindAttribLocation(prog, 0, 'a_pos')
  gl.linkProgram(prog)
  return { prog, shaders }
}

/** Waits for a program and looks up all its uniforms. Throws with the driver's message on failure. */
function finish(gl: WebGL2RenderingContext, b: { prog: WebGLProgram; shaders: WebGLShader[] }): Program {
  if (!gl.getProgramParameter(b.prog, gl.LINK_STATUS) && !gl.isContextLost()) {
    const log = b.shaders.map((s) => gl.getShaderInfoLog(s)).filter(Boolean).join('\n') || gl.getProgramInfoLog(b.prog)
    b.shaders.forEach((s) => gl.deleteShader(s))
    gl.deleteProgram(b.prog)
    throw new Error(`Shader failed: ${log}`)
  }
  b.shaders.forEach((s) => gl.deleteShader(s))
  const u: Program['u'] = {}
  const n = (gl.getProgramParameter(b.prog, gl.ACTIVE_UNIFORMS) as number) ?? 0
  for (let i = 0; i < n; i++) {
    const name = gl.getActiveUniform(b.prog, i)!.name.replace(/\[0\]$/, '')
    u[name] = gl.getUniformLocation(b.prog, name)
  }
  return { prog: b.prog, u }
}

export const compile = (gl: WebGL2RenderingContext, vs: string, fs: string): Program => finish(gl, begin(gl, vs, fs))

type Slot = { state: 'compiling'; b: ReturnType<typeof begin> } | { state: 'ready'; program: Program } | { state: 'failed'; error: string }

/** Programs of effects and transitions, compiled on first use or ahead of time. */
export class PresetPrograms {
  private slots = new Map<string, Slot>()
  private parallel: { COMPLETION_STATUS_KHR: number } | null

  constructor(private readonly gl: WebGL2RenderingContext) {
    this.parallel = gl.getExtension('KHR_parallel_shader_compile')
  }

  /** Starts compiling a preset if it isn't yet. Never blocks. */
  warm(m: EffectModule | TransitionModule): void {
    const key = `${m.kind}:${m.id}`
    if (!this.slots.has(key)) this.slots.set(key, { state: 'compiling', b: begin(this.gl, FULL_VS, m.kind === 'effect' ? effectShader(m) : transitionShader(m)) })
  }

  /** True once `get` won't have to wait. */
  ready(m: EffectModule | TransitionModule): boolean {
    const s = this.slots.get(`${m.kind}:${m.id}`)
    if (!s) return false
    if (s.state !== 'compiling' || !this.parallel) return true
    return this.gl.getProgramParameter(s.b.prog, this.parallel.COMPLETION_STATUS_KHR) === true
  }

  /** The preset's program, or undefined if this GPU can't compile it (reported once; the effect is skipped). */
  get(m: EffectModule | TransitionModule): Program | undefined {
    this.warm(m)
    const key = `${m.kind}:${m.id}`
    let s = this.slots.get(key)!
    if (s.state === 'compiling') {
      try {
        s = { state: 'ready', program: finish(this.gl, s.b) }
      } catch (err) {
        s = { state: 'failed', error: (err as Error).message }
        console.error(`[preview] ${m.kind} "${m.name}" is unavailable on this GPU:`, s.error)
      }
      this.slots.set(key, s)
    }
    return s.state === 'ready' ? s.program : undefined
  }

  error(m: EffectModule | TransitionModule): string | undefined {
    const s = this.slots.get(`${m.kind}:${m.id}`)
    return s?.state === 'failed' ? s.error : undefined
  }

  dispose(): void {
    for (const s of this.slots.values()) {
      if (s.state === 'ready') this.gl.deleteProgram(s.program.prog)
      else if (s.state === 'compiling') this.gl.deleteProgram(s.b.prog)
    }
    this.slots.clear()
  }
}

export function setParams(gl: WebGL2RenderingContext, p: Program, values: UniformValues): void {
  for (const [name, v] of Object.entries(values)) {
    const loc = p.u[name]
    if (!loc) continue
    if (typeof v === 'number') gl.uniform1f(loc, v)
    else gl.uniform3f(loc, v[0], v[1], v[2])
  }
}
