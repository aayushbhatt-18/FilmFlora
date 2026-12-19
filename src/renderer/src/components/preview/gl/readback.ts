import type { ExportPixels } from '@shared/export'
import { compile, type Program } from './programs'
import { FULL_VS } from './shaders'

/**
 * Brings rendered frames back from the GPU for the encoder without stalling:
 * a shader lays the picture out as the encoder wants it (4:2:0 planes, or
 * rows top-down), the result is copied into a buffer, and that buffer is read
 * a moment later when the GPU is done.
 */

/** Texels per row of the packed picture: 4096 bytes, so rows need no padding. */
const ROW = 1024

const PACK_FS = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D u_tex;
uniform ivec2 u_size;
uniform int u_planar;
out vec4 o;
// Targets are stored bottom-up; the file wants the top row first.
vec3 px(int x, int y) { return texelFetch(u_tex, ivec2(clamp(x, 0, u_size.x - 1), u_size.y - 1 - clamp(y, 0, u_size.y - 1)), 0).rgb; }
const vec3 L = vec3(0.2126, 0.7152, 0.0722);
float byteAt(int i) {
  int n = u_size.x * u_size.y;
  if (i < n) return (16.0 + 219.0 * dot(px(i % u_size.x, i / u_size.x), L)) / 255.0;
  i -= n;
  int cw = u_size.x / 2;
  int m = cw * (u_size.y / 2);
  bool red = i >= m;
  if (red) i -= m;
  if (i >= m) return 0.0;
  int x = (i % cw) * 2;
  int y = (i / cw) * 2;
  // Chroma sits on the left pixel and between the two rows (the usual 4:2:0 layout).
  vec3 c = (px(x - 1, y) + 2.0 * px(x, y) + px(x + 1, y) + px(x - 1, y + 1) + 2.0 * px(x, y + 1) + px(x + 1, y + 1)) / 8.0;
  float l = dot(c, L);
  return (128.0 + 224.0 * (red ? (c.r - l) / 1.5748 : (c.b - l) / 1.8556)) / 255.0;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  if (u_planar == 0) { o = vec4(px(p.x, p.y), 1.0); return; }
  int i = (p.y * ${ROW} + p.x) * 4;
  o = vec4(byteAt(i), byteAt(i + 1), byteAt(i + 2), byteAt(i + 3));
}`

/** Gives the browser a turn without the 4 ms minimum of nested timers. */
const channel = new MessageChannel()
const turns: (() => void)[] = []
channel.port1.onmessage = () => turns.shift()?.()
export const nextTurn = (): Promise<void> =>
  new Promise((resolve) => {
    turns.push(resolve)
    channel.port2.postMessage(0)
  })

export class Readback {
  private prog: Program
  private tex: WebGLTexture
  private fbo: WebGLFramebuffer
  private buffers: WebGLBuffer[] = []
  private readonly tw: number
  private readonly th: number
  private readonly bytes: number

  constructor(
    private readonly gl: WebGL2RenderingContext,
    readonly width: number,
    readonly height: number,
    readonly pixels: ExportPixels
  ) {
    this.prog = compile(gl, FULL_VS, PACK_FS)
    this.bytes = pixels === 'rgba' ? width * height * 4 : (width * height * 3) / 2
    this.tw = pixels === 'rgba' ? width : ROW
    this.th = pixels === 'rgba' ? height : Math.ceil(this.bytes / (ROW * 4))
    this.tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, this.tex)
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, this.tw, this.th)
    this.fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.tex, 0)
  }

  /** Starts copying `tex`; the returned function waits for the pixels. `draw` draws the full-screen quad. */
  start(tex: WebGLTexture, draw: () => void): () => Promise<ArrayBuffer> {
    const gl = this.gl
    gl.useProgram(this.prog.prog)
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo)
    gl.viewport(0, 0, this.tw, this.th)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.uniform1i(this.prog.u.u_tex, 0)
    gl.uniform2i(this.prog.u.u_size, this.width, this.height)
    gl.uniform1i(this.prog.u.u_planar, this.pixels === 'i420' ? 1 : 0)
    draw()
    const size = this.tw * this.th * 4
    let buf = this.buffers.pop()
    if (buf) gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf)
    else {
      buf = gl.createBuffer()!
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf)
      gl.bufferData(gl.PIXEL_PACK_BUFFER, size, gl.STREAM_READ)
    }
    gl.readPixels(0, 0, this.tw, this.th, gl.RGBA, gl.UNSIGNED_BYTE, 0)
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
    gl.flush()
    return async () => {
      while (sync) {
        if (gl.isContextLost()) throw new Error('The graphics driver stopped responding')
        const s = gl.clientWaitSync(sync, 0, 0)
        if (s === gl.ALREADY_SIGNALED || s === gl.CONDITION_SATISFIED) break
        if (s === gl.WAIT_FAILED) throw new Error('The picture could not be read from the graphics card')
        await nextTurn()
      }
      gl.deleteSync(sync)
      const out = new Uint8Array(this.bytes)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buf)
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, out)
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
      this.buffers.push(buf)
      return out.buffer
    }
  }

  dispose(): void {
    const gl = this.gl
    gl.deleteTexture(this.tex)
    gl.deleteFramebuffer(this.fbo)
    gl.deleteProgram(this.prog.prog)
    for (const b of this.buffers) gl.deleteBuffer(b)
  }
}
