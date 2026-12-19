import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Curved tube screen with scan lines and a phosphor mask. */
export default defineEffect({
  id: 'crt-monitor',
  name: 'CRT Monitor',
  category: 'Retro',
  params: { curve: num('Curvature', 0, 100, 40), lines: num('Scan Lines', 0, 100, 45), mask: num('Phosphor Mask', 0, 100, 35) },
  thumbnail: { time: 0 },
  css: 'contrast(1.1) saturate(1.2)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 d = uv * 2.0 - 1.0;
    d *= 1.0 + (d.yx * d.yx) * p_curve / 100.0 * 0.12;
    vec2 q = d * 0.5 + 0.5;
    vec4 c = src(q);
    c.rgb *= 1.0 - p_lines / 100.0 * 0.45 * (0.5 + 0.5 * cos(q.y * 270.0 * TAU));
    float m = mod(floor(q.x * ratio() * 810.0), 3.0);
    vec3 stripe = m < 0.5 ? vec3(1, 0, 0) : m < 1.5 ? vec3(0, 1, 0) : vec3(0, 0, 1);
    c.rgb *= mix(vec3(1.0), stripe * 1.6 + 0.45, p_mask / 100.0 * 0.6) * 1.15;
    vec2 e = smoothstep(vec2(0.0), vec2(0.004), q) * (1.0 - smoothstep(vec2(0.996), vec2(1.0), q));
    return vec4(c.rgb * e.x * e.y, c.a);
  }
  `
})
