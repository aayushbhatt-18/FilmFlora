import { ADJUST_GLSL } from '@engine/colorAdjust'
import { PRO_GLSL } from '@engine/colorPro'

/**
 * GLSL ES 3.00 programs of the compositor.
 *
 * Conventions:
 *  - Every intermediate texture holds PREMULTIPLIED alpha.
 *  - Source textures (video, images, canvases) are uploaded with straight alpha.
 *  - All passes use one unit quad with corners at ±0.5.
 *  - Render targets are stored bottom-up (GL convention); a full-screen pass
 *    samples them with uv = ndc·0.5 + 0.5, so orientation stays consistent
 *    from layer pass to screen.
 */

/** Places a source on the frame with a 3×3 matrix (unit quad → clip space). */
export const LAYER_VS = /* glsl */ `#version 300 es
in vec2 a_pos;
uniform mat3 u_matrix;
uniform vec4 u_srcRect; // uv x, y, w, h within the source texture
out vec2 v_uv;
out vec2 v_ndc;
void main() {
  vec3 p = u_matrix * vec3(a_pos, 1.0);
  gl_Position = vec4(p.xy, 0.0, 1.0);
  v_ndc = p.xy;
  // a_pos.y = -0.5 is the top edge of the picture; source textures start at their top row.
  v_uv = u_srcRect.xy + (a_pos + 0.5) * u_srcRect.zw;
}
`

/** Samples a source, applies the whole Color tab and the vignette, and anti-aliases the edges. */
export const LAYER_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
in vec2 v_ndc;
uniform sampler2D u_src;
uniform mat3 u_boxInv;   // clip space → clip-local box coordinates (−0.5..0.5)
uniform bool u_aa;       // feather the quad's edges by one pixel
uniform bool u_color;    // apply adjustColor()
uniform bool u_solid;    // ignore the texture, use u_solidColor
uniform vec4 u_solidColor;
uniform bool u_premul;   // the source is one of our own targets (premultiplied)
${ADJUST_GLSL}
${PRO_GLSL}
out vec4 o;
void main() {
  vec4 c = u_solid ? u_solidColor : texture(u_src, v_uv);
  vec3 rgb = u_premul ? c.rgb / max(c.a, 1e-4) : c.rgb;
  if (u_matchAmt > 0.0) rgb = mix(rgb, clamp(u_matchM * rgb + u_matchO, 0.0, 1.0), u_matchAmt);
  if (u_color) rgb = adjustColor(rgb);
  rgb = proColor(rgb);
  vec2 local = (u_boxInv * vec3(v_ndc, 1.0)).xy;
  if (u_vignette > 0.0) rgb *= vignetteFactor(local);
  float a = c.a;
  if (u_aa) {
    vec2 fw = max(fwidth(local), vec2(1e-6));
    vec2 e = (0.5 - abs(local)) / fw;
    a *= clamp(min(e.x, e.y) + 0.5, 0.0, 1.0);
  }
  o = vec4(rgb * a, a);
}
`

/** Full-screen pass (unit quad → whole target). */
export const FULL_VS = /* glsl */ `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  gl_Position = vec4(a_pos * 2.0, 0.0, 1.0);
  v_uv = a_pos + 0.5;
}
`

/** One direction of a separable Gaussian blur on a premultiplied texture. */
export const BLUR_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_texel;   // one texel in the blur direction
uniform float u_sigma;  // in texels
out vec4 o;
void main() {
  float reach = ceil(u_sigma * 3.0);
  float stride = max(1.0, ceil(reach / 48.0)); // at most 48 taps per side
  vec4 sum = texture(u_tex, v_uv);
  float wsum = 1.0;
  for (int i = 1; i <= 48; i++) {
    float x = float(i) * stride;
    if (x > reach) break;
    float w = exp(-(x * x) / (2.0 * u_sigma * u_sigma));
    sum += w * (texture(u_tex, v_uv + u_texel * x) + texture(u_tex, v_uv - u_texel * x));
    wsum += 2.0 * w;
  }
  o = sum / wsum;
}
`

/** Drop shadow: the layer's alpha, offset, as translucent black (premultiplied). */
export const SHADOW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_offset;  // uv units
uniform float u_opacity;
out vec4 o;
void main() {
  float a = texture(u_tex, v_uv - u_offset).a * u_opacity;
  o = vec4(0.0, 0.0, 0.0, a);
}
`

/**
 * Blends a premultiplied layer onto the opaque composite with the W3C
 * separable blend modes: result = (1 − αs)·Cb + αs·B(Cb, Cs).
 */
export const BLEND_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_dst;
uniform sampler2D u_src;
uniform int u_mode;
uniform float u_opacity;
out vec4 o;

vec3 screenB(vec3 b, vec3 s) { return b + s - b * s; }
vec3 hardLight(vec3 b, vec3 s) {
  return mix(b * 2.0 * s, screenB(b, 2.0 * s - 1.0), step(0.5, s));
}
vec3 blendMode(vec3 b, vec3 s) {
  if (u_mode == 1) return b * s;                     // multiply
  if (u_mode == 2) return screenB(b, s);             // screen
  if (u_mode == 3) return hardLight(s, b);           // overlay = hard-light with layers swapped
  if (u_mode == 4) return min(vec3(1.0), b + s);     // add (linear dodge)
  if (u_mode == 5) return min(b, s);                 // darken
  if (u_mode == 6) return max(b, s);                 // lighten
  if (u_mode == 7) return abs(b - s);                // difference
  return s;                                          // normal
}
void main() {
  vec4 src = texture(u_src, v_uv) * u_opacity;
  vec4 dst = texture(u_dst, v_uv);
  vec3 cs = src.a > 0.0 ? src.rgb / src.a : vec3(0.0);
  vec3 cb = dst.a > 0.0 ? dst.rgb / dst.a : vec3(0.0);
  // W3C compositing with a backdrop that may be see-through (inside compound clips); on an opaque one this is the usual formula.
  vec3 mixed = mix(cs, blendMode(cb, cs), dst.a);
  o = vec4(mixed * src.a + dst.rgb * (1.0 - src.a), src.a + dst.a * (1.0 - src.a));
}
`

/** A filter: the picture through a 3D LUT, mixed by intensity. */
export const LOOK_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform highp sampler3D u_lut;
uniform float u_amount;
out vec4 o;
void main() {
  vec4 c = texture(u_tex, v_uv);
  vec3 rgb = c.rgb / max(c.a, 1e-4);
  float n = float(textureSize(u_lut, 0).x);
  vec3 graded = texture(u_lut, (clamp(rgb, 0.0, 1.0) * (n - 1.0) + 0.5) / n).rgb;
  o = vec4(mix(rgb, graded, u_amount) * c.a, c.a);
}
`

/** Puts one premultiplied picture over another, keeping transparency (shadow under layer). */
export const OVER_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_bottom;
uniform sampler2D u_top;
uniform float u_opacity;
out vec4 o;
void main() {
  vec4 t = texture(u_top, v_uv);
  o = (t + texture(u_bottom, v_uv) * (1.0 - t.a)) * u_opacity;
}
`

export const COPY_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
out vec4 o;
void main() { o = vec4(texture(u_tex, v_uv).rgb, 1.0); }
`

export const BLEND_MODE_INDEX: Record<string, number> = {
  normal: 0,
  multiply: 1,
  screen: 2,
  overlay: 3,
  add: 4,
  darken: 5,
  lighten: 6,
  difference: 7
}
