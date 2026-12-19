/**
 * Programs for the picture tools that run before colour and effects:
 * slow-motion in-between frames, stabilization, lens correction, cutouts,
 * chroma key and Auto Enhance (PREP), and clip masks (MASK).
 * Same conventions as shaders.ts: results are premultiplied and bottom-up.
 */

export const PREP_VS = /* glsl */ `#version 300 es
in vec2 a_pos;
out vec2 v_p; // position in the target, 0..1, y down
void main() {
  gl_Position = vec4(a_pos.x * 2.0, -a_pos.y * 2.0, 0.0, 1.0);
  v_p = a_pos + 0.5;
}
`

export const PREP_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_p;
uniform sampler2D u_src;
uniform vec4 u_rect;      // the whole picture inside the source texture: x, y, w, h
uniform bool u_premul;
uniform vec4 u_crop;      // part of the picture to draw (fractions): x, y, w, h
uniform float u_aspect;   // picture width / height
// In-between frames
uniform sampler2D u_next;
uniform vec4 u_nextRect;
uniform float u_mix;      // 0 = only this frame
uniform sampler2D u_flow; // movement from this frame to the next (fractions), z = mismatch
uniform bool u_useFlow;
// Stabilization: sample at centre + m·(p − centre) + d (picture heights)
uniform bool u_stab;
uniform vec4 u_stabM;     // cos·s/zoom, sin·s/zoom, dx, dy
// Lens correction
uniform vec2 u_lens;
// Cutout
uniform sampler2D u_matte;
uniform bool u_useMatte;
uniform vec2 u_matteEdge; // threshold and softness
uniform bool u_matteInvert;
// Chroma key
uniform bool u_key;
uniform vec2 u_keyC;
uniform vec3 u_keyP;      // inner, soft, spill
// Auto Enhance
uniform float u_enhAmt;
uniform vec3 u_enhLo;
uniform vec3 u_enhHi;
uniform vec2 u_enhGS;     // gamma, saturation
uniform bool u_showAlpha;
out vec4 o;

vec4 straight(vec4 c) { return u_premul ? vec4(c.rgb / max(c.a, 1e-4), c.a) : c; }

void main() {
  vec2 p = u_crop.xy + v_p * u_crop.zw;
  vec2 asp = vec2(u_aspect, 1.0);
  vec2 q = (p - 0.5) * asp;
  if (u_stab) q = vec2(u_stabM.x * q.x - u_stabM.y * q.y, u_stabM.y * q.x + u_stabM.x * q.y) + u_stabM.zw;
  if (u_lens != vec2(0.0)) {
    float r2 = dot(q, q) / (dot(asp, asp) * 0.25);
    q *= 1.0 + u_lens.x * r2 + u_lens.y * r2 * r2;
  }
  p = q / asp + 0.5;
  // One pixel of softness where the picture ends inside the frame.
  vec2 fw = max(fwidth(p), vec2(1e-6));
  vec2 e = min(p, 1.0 - p) / fw + 0.5;
  float inside = (u_stab || u_lens != vec2(0.0)) ? clamp(min(e.x, e.y), 0.0, 1.0) : 1.0;
  p = clamp(p, 0.0, 1.0);

  vec4 c;
  if (u_mix > 0.0) {
    vec2 m = vec2(0.0);
    if (u_useFlow) {
      vec3 f = texture(u_flow, vec2(p.x, 1.0 - p.y)).xyz;
      m = f.xy * (1.0 - smoothstep(0.10, 0.20, f.z)); // unreliable movement: plain blend
    }
    vec2 a = clamp(p - m * u_mix, 0.0, 1.0);
    vec2 b = clamp(p + m * (1.0 - u_mix), 0.0, 1.0);
    c = mix(straight(texture(u_src, u_rect.xy + a * u_rect.zw)), straight(texture(u_next, u_nextRect.xy + b * u_nextRect.zw)), u_mix);
  } else {
    c = straight(texture(u_src, u_rect.xy + p * u_rect.zw));
  }
  vec3 rgb = c.rgb;
  float a = c.a * inside;

  if (u_useMatte) {
    float m = texture(u_matte, p).r;
    m = smoothstep(u_matteEdge.x - u_matteEdge.y, u_matteEdge.x + u_matteEdge.y, m);
    a *= u_matteInvert ? 1.0 - m : m;
  }
  if (u_key) {
    float y = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
    vec2 ch = vec2((rgb.b - y) / 1.8556, (rgb.r - y) / 1.5748);
    a *= smoothstep(0.0, 1.0, (distance(ch, u_keyC) - u_keyP.x) / u_keyP.y);
    // Spill: take back chroma that points towards the key colour.
    float len = length(u_keyC);
    if (len > 1e-3) {
      vec2 k = u_keyC / len;
      float along = dot(ch, k);
      float across = abs(dot(ch, vec2(-k.y, k.x)));
      ch -= k * max(0.0, along - across * 0.5) * u_keyP.z;
      rgb = vec3(y + 1.5748 * ch.y, 0.0, y + 1.8556 * ch.x);
      rgb.g = (y - 0.2126 * rgb.r - 0.0722 * rgb.b) / 0.7152;
      rgb = clamp(rgb, 0.0, 1.0);
    }
  }
  if (u_enhAmt > 0.0) {
    vec3 g = pow(clamp((rgb - u_enhLo) / max(u_enhHi - u_enhLo, vec3(0.05)), 0.0, 1.0), vec3(1.0 / u_enhGS.x));
    float y = dot(g, vec3(0.2126, 0.7152, 0.0722));
    g = clamp(mix(vec3(y), g, u_enhGS.y), 0.0, 1.0);
    rgb = mix(rgb, g, u_enhAmt);
  }
  o = u_showAlpha ? vec4(vec3(a), 1.0) : vec4(rgb * a, a);
}
`

/** Multiplies a frame-sized layer by a soft polygon. Distances are measured in the clip's own picture pixels. */
export const MASK_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform mat3 u_boxInv;     // clip space → picture box (−0.5..0.5)
uniform vec2 u_box;        // picture size in pixels
uniform vec2 u_pts[128];
uniform int u_n;
uniform float u_feather;
uniform bool u_invert;
out vec4 o;
void main() {
  vec4 c = texture(u_tex, v_uv);
  if (c.a == 0.0) { o = c; return; }
  vec2 p = (u_boxInv * vec3(v_uv * 2.0 - 1.0, 1.0)).xy * u_box;
  float d = 1e20;
  bool inside = false;
  int j = u_n - 1;
  for (int i = 0; i < u_n; i++) {
    vec2 a = u_pts[i];
    vec2 b = u_pts[j];
    vec2 e = b - a;
    vec2 w = p - a;
    vec2 q = w - e * clamp(dot(w, e) / max(dot(e, e), 1e-9), 0.0, 1.0);
    d = min(d, dot(q, q));
    if ((a.y > p.y) != (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
    j = i;
  }
  d = sqrt(d) * (inside ? -1.0 : 1.0);
  float px = length(vec2(length(dFdx(p)), length(dFdy(p)))) * 0.7071;
  float w = max(u_feather, px);
  float m = smoothstep(0.0, 1.0, clamp(0.5 - d / w, 0.0, 1.0));
  o = c * (u_invert ? 1.0 - m : m);
}
`

/** Brightness of a source, box-filtered down to the (small) target. */
export const LUMA_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_src;
uniform vec4 u_rect;
uniform vec2 u_texel; // one target pixel
out vec4 o;
void main() {
  vec2 p = vec2(v_uv.x, 1.0 - v_uv.y);
  float y = 0.0;
  for (int j = 0; j < 4; j++)
    for (int i = 0; i < 4; i++) {
      vec2 q = clamp(p + (vec2(float(i), float(j)) - 1.5) * 0.25 * u_texel, 0.0, 1.0);
      y += dot(texture(u_src, u_rect.xy + q * u_rect.zw).rgb, vec3(0.2126, 0.7152, 0.0722));
    }
  o = vec4(vec3(y / 16.0), 1.0);
}
`

/** Block matching between two brightness pictures, refining a coarser result. Output: movement (fractions, y down) and mismatch. */
export const FLOW_FS = /* glsl */ `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_a;
uniform sampler2D u_b;
uniform sampler2D u_base;
uniform bool u_hasBase;
uniform vec2 u_texel;
uniform int u_reach;
out vec4 o;
float cost(vec2 m) {
  float s = 0.0;
  for (int j = -1; j <= 1; j++)
    for (int i = -1; i <= 1; i++) {
      vec2 k = vec2(float(i), float(j)) * 1.5 * u_texel;
      s += abs(texture(u_a, v_uv + k).r - texture(u_b, v_uv + k + m).r);
    }
  return s / 9.0;
}
void main() {
  vec2 base = u_hasBase ? texture(u_base, v_uv).xy * vec2(1.0, -1.0) : vec2(0.0);
  vec2 best = base;
  float c0 = cost(base);
  float bestC = c0 - 0.002;
  for (int j = -u_reach; j <= u_reach; j++)
    for (int i = -u_reach; i <= u_reach; i++) {
      vec2 off = vec2(float(i), float(j));
      vec2 m = base + off * u_texel;
      // A small price for moving keeps flat areas still.
      float c = cost(m) + length(off) * 0.0008;
      if (c < bestC) { bestC = c; best = m; }
    }
  o = vec4(best * vec2(1.0, -1.0), max(bestC, 0.0), 1.0);
}
`
