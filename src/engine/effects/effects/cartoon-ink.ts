import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Flat colour steps with dark outlines. */
export default defineEffect({
  id: 'cartoon-ink',
  name: 'Cartoon Ink',
  category: 'Stylize',
  popular: true,
  params: { levels: num('Color Steps', 2, 16, 6), ink: num('Ink', 0, 100, 70), width: num('Line Width', 1, 8, 2, 0.5, 'px') },
  thumbnail: { time: 0 },
  css: 'contrast(1.4) saturate(1.5)',
  glsl: /* glsl */ `
  float lum(vec2 uv) { return luma(src(uv).rgb); }
  vec4 effect(vec2 uv) {
    vec2 e = px(p_width);
    vec4 c = vec4(0.0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) c += src(uv + vec2(x, y) * e);
    c /= 9.0;
    vec3 hsv = rgb2hsv(c.rgb);
    hsv.z = (floor(hsv.z * p_levels) + smoothstep(0.35, 0.65, fract(hsv.z * p_levels))) / p_levels;
    hsv.y = min(1.0, hsv.y * 1.35);
    float gx = lum(uv + vec2(e.x, 0)) - lum(uv - vec2(e.x, 0)), gy = lum(uv + vec2(0, e.y)) - lum(uv - vec2(0, e.y));
    float line = smoothstep(0.06, 0.22, length(vec2(gx, gy))) * p_ink / 100.0;
    return vec4(hsv2rgb(hsv) * (1.0 - line), c.a);
  }
  `
})
