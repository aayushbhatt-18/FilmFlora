import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Graphite lines and hatching on paper. */
export default defineEffect({
  id: 'pencil-sketch',
  name: 'Pencil Sketch',
  category: 'Stylize',
  params: { strength: num('Line Strength', 0, 100, 65), hatch: num('Hatching', 0, 100, 45), tint: num('Keep Color', 0, 100, 0) },
  thumbnail: { time: 0 },
  css: 'grayscale(1) contrast(1.6) brightness(1.15)',
  glsl: /* glsl */ `
  float lum(vec2 uv) { return luma(src(uv).rgb); }
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    vec2 e = px(2.0);
    float gx = lum(uv + vec2(e.x, 0)) - lum(uv - vec2(e.x, 0)), gy = lum(uv + vec2(0, e.y)) - lum(uv - vec2(0, e.y));
    float l = luma(c.rgb);
    float line = clamp(length(vec2(gx, gy)) * 7.0 * p_strength / 100.0, 0.0, 1.0);
    vec2 q = uv * vec2(ratio(), 1.0) * 150.0;
    float h1 = smoothstep(0.35, 0.65, abs(fract(q.x + q.y + vnoise(q * 0.3)) - 0.5) * 2.0);
    float h2 = smoothstep(0.35, 0.65, abs(fract(q.x - q.y + vnoise(q * 0.3 + 9.0)) - 0.5) * 2.0);
    float hatch = (1.0 - h1) * (1.0 - smoothstep(0.2, 0.55, l)) + (1.0 - h2) * (1.0 - smoothstep(0.08, 0.3, l));
    float g = 0.97 - 0.05 * vnoise(q * 2.0) - line * 0.9 - hatch * 0.5 * p_hatch / 100.0;
    vec3 paper = vec3(clamp(g, 0.05, 1.0));
    return vec4(mix(paper, paper * (c.rgb + 0.15) * 1.2, p_tint / 100.0) * c.a, c.a);
  }
  `
})
