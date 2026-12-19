import type { EffectModule, ParamSpecs, TransitionModule } from './types'

/** Helpers every preset shader can use. */
const COMMON = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
in vec2 v_uv;
out vec4 o_color;
uniform vec2 u_res;     // target size in pixels
uniform float u_time;   // seconds since the clip (or transition) started
#define PI 3.14159265358979
#define TAU 6.28318530717959
float ratio() { return u_res.x / u_res.y; }
/** n reference pixels (1/1080 of the picture height) as a uv distance: looks the same at every preview quality. */
vec2 px(float n) { return vec2(n / ratio(), n) / 1080.0; }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec2 hash2(vec2 p) { return vec2(hash(p), hash(p + 57.31)); }
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float s = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + 17.0; a *= 0.5; }
  return s;
}
mat2 rot(float a) { float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
vec3 rgb2hsv(vec3 c) {
  vec4 K = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0);
  vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r));
  float d = q.x - min(q.w, q.y);
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + 1e-10)), d / (q.x + 1e-10), q.x);
}
vec3 hsv2rgb(vec3 c) { vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0); return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y); }
vec2 mirrorUv(vec2 uv) { return 1.0 - abs(1.0 - mod(uv, 2.0)); }
float inside(vec2 uv) { return step(0.0, uv.x) * step(uv.x, 1.0) * step(0.0, uv.y) * step(uv.y, 1.0); }
`

export const EFFECT_PRELUDE = /* glsl */ `${COMMON}
uniform sampler2D u_tex;   // previous pass (the picture itself on pass 0)
uniform sampler2D u_orig;  // the picture before this effect
uniform int u_pass;
uniform float u_progress;  // position in the clip, 0..1
/** Reads the previous pass / the untouched picture. Positions outside repeat the edge. */
vec4 src(vec2 uv) { return texture(u_tex, vec2(uv.x, 1.0 - uv.y)); }
vec4 orig(vec2 uv) { return texture(u_orig, vec2(uv.x, 1.0 - uv.y)); }
/** Edges mirrored instead of smeared, for effects that move the picture. */
vec4 srcM(vec2 uv) { return src(mirrorUv(uv)); }
/** Gaussian blur along \`dir\` (1,0) or (0,1); sigma in reference pixels. */
vec4 gauss(vec2 uv, vec2 dir, float sigma) {
  float s = sigma * u_res.y / 1080.0;
  if (s < 0.3) return src(uv);
  float reach = ceil(s * 2.6);
  float stride = max(1.0, reach / 24.0);
  vec2 texel = dir / u_res;
  vec4 sum = src(uv);
  float w = 1.0;
  for (int i = 1; i <= 24; i++) {
    float x = float(i) * stride;
    if (x > reach) break;
    float k = exp(-x * x / (2.0 * s * s));
    sum += k * (src(uv + texel * x) + src(uv - texel * x));
    w += 2.0 * k;
  }
  return sum / w;
}
`

const EFFECT_MAIN = /* glsl */ `
void main() {
  vec4 c = effect(vec2(v_uv.x, 1.0 - v_uv.y));
  c.a = clamp(c.a, 0.0, 1.0);
  o_color = vec4(clamp(c.rgb, 0.0, c.a), c.a); // stay valid premultiplied colour
}
`

export const TRANSITION_PRELUDE = /* glsl */ `${COMMON}
uniform sampler2D u_from;
uniform sampler2D u_to;
uniform float u_p;
/** Outgoing / incoming picture; transparent outside the frame. */
vec4 A(vec2 uv) { return texture(u_from, vec2(uv.x, 1.0 - uv.y)) * inside(uv); }
vec4 B(vec2 uv) { return texture(u_to, vec2(uv.x, 1.0 - uv.y)) * inside(uv); }
/** The same with mirrored edges. */
vec4 Am(vec2 uv) { return A(mirrorUv(uv)); }
vec4 Bm(vec2 uv) { return B(mirrorUv(uv)); }
/** 0 at both ends, 1 in the middle: scales anything that must vanish at the cuts. */
float bell(float p) { return sin(clamp(p, 0.0, 1.0) * PI); }
/** Opaque colour over what either picture covers, so the area around a small layer stays clear. */
vec4 fill(vec3 c, vec2 uv) { return vec4(c, 1.0) * max(A(uv).a, B(uv).a); }
/**
 * Where the view ray through \`s\` (centred, height 1, y down) meets a plane
 * through \`c\` spanned by \`u\` and the vertical: xy = position on the plane,
 * z = ray length (negative: behind the camera).
 */
vec3 planeHit(vec2 s, vec3 c, vec3 u, float cam) {
  vec3 D = vec3(s, cam), O = vec3(0.0, 0.0, -cam), n = vec3(-u.z, 0.0, u.x);
  float den = dot(D, n);
  if (abs(den) < 1e-6) return vec3(0.0, 0.0, -1.0);
  float t = dot(c - O, n) / den;
  vec3 P = O + t * D;
  return vec3(dot(P - c, u), P.y - c.y, t);
}
/** Centred coordinates (height 1) and back. */
vec2 toC(vec2 uv) { return (uv - 0.5) * vec2(ratio(), 1.0); }
vec2 toUv(vec2 c) { return c / vec2(ratio(), 1.0) + 0.5; }
`

const TRANSITION_MAIN = /* glsl */ `
void main() {
  vec4 c = transition(vec2(v_uv.x, 1.0 - v_uv.y), u_p);
  c.a = clamp(c.a, 0.0, 1.0);
  o_color = vec4(clamp(c.rgb, 0.0, c.a), c.a);
}
`

const uniforms = (params: ParamSpecs): string =>
  Object.entries(params)
    .map(([k, s]) => `uniform ${s.type === 'string' && s.default.startsWith('#') ? 'vec3' : 'float'} p_${k};`)
    .join('\n')

export const effectShader = (m: EffectModule): string => `${EFFECT_PRELUDE}\n${uniforms(m.params)}\n${m.glsl}\n${EFFECT_MAIN}`
export const transitionShader = (m: TransitionModule): string => `${TRANSITION_PRELUDE}\n${uniforms(m.params)}\n${m.glsl}\n${TRANSITION_MAIN}`

/** Uniform value of a parameter: number, or [r,g,b] (0..1) for colours. */
export function uniformValue(spec: ParamSpecs[string], value: unknown): number | [number, number, number] {
  if (spec.type === 'number') return Number(value)
  if (spec.type === 'boolean') return value === true ? 1 : 0
  const s = String(value)
  if (spec.default.startsWith('#')) return hexToRgb(s)
  return Math.max(0, (spec.options ?? []).indexOf(s))
}

export function hexToRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1, 7), 16)
  return Number.isFinite(n) ? [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255] : [0, 0, 0]
}
