import { defaultUniforms } from '@engine/effects/applied'
import { EFFECTS, TRANSITIONS } from '@engine/effects/registry'
import { PresetPrograms, setParams } from './gl/programs'

/**
 * Self-check used by the end-to-end tests: compiles every effect and
 * transition on this GPU, and checks that each transition shows exactly the
 * outgoing picture at 0 and the incoming one at 1. Returns the problems found.
 */
export function checkPresets(): string[] {
  const S = 64
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = S
  const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true })
  if (!gl) return ['WebGL2 is not available']
  const presets = new PresetPrograms(gl)
  const problems: string[] = []
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer())
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, 0.5, 0.5]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  gl.viewport(0, 0, S, S)
  const solid = (unit: number, rgb: number[]) => {
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture())
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([...rgb, 255]))
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  }
  const from = [200, 40, 60]
  const to = [30, 90, 210]
  solid(0, from)
  solid(1, to)
  for (const m of EFFECTS.values()) if (!presets.get(m)) problems.push(`effect ${m.id}: ${presets.error(m)}`)
  const px = new Uint8Array(S * S * 4)
  for (const m of TRANSITIONS.values()) {
    const p = presets.get(m)
    if (!p) {
      problems.push(`transition ${m.id}: ${presets.error(m)}`)
      continue
    }
    for (const [at, want] of [[0, from], [1, to]] as const) {
      gl.useProgram(p.prog)
      gl.uniform1i(p.u.u_from, 0)
      gl.uniform1i(p.u.u_to, 1)
      gl.uniform2f(p.u.u_res, S, S)
      gl.uniform1f(p.u.u_time, at)
      gl.uniform1f(p.u.u_p, at)
      setParams(gl, p, defaultUniforms(m.params))
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
      gl.readPixels(0, 0, S, S, gl.RGBA, gl.UNSIGNED_BYTE, px)
      let bad = 0
      for (let i = 0; i < px.length; i += 4) if (want.some((v, k) => Math.abs(px[i + k] - v) > 4)) bad++
      if (bad) problems.push(`transition ${m.id}: ${((bad / (S * S)) * 100).toFixed(1)}% of pixels wrong at ${at}`)
    }
  }
  presets.dispose()
  gl.getExtension('WEBGL_lose_context')?.loseContext()
  return problems
}
