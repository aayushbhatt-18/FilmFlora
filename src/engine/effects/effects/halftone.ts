import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Printed dots, in black or in four-colour style. */
export default defineEffect({
  id: 'halftone',
  name: 'Halftone',
  category: 'Stylize',
  params: { size: num('Dot Size', 3, 60, 10, 1, 'px'), angle: num('Angle', 0, 90, 22, 1, '°'), tint: num('Color', 0, 100, 60) },
  thumbnail: { time: 0 },
  css: 'contrast(1.4)',
  glsl: /* glsl */ `
  float dots(vec2 uv, float ang, float v) {
    vec2 q = rot(radians(ang)) * (uv * vec2(ratio(), 1.0)) * 1080.0 / p_size;
    float r = length(fract(q) - 0.5), R = sqrt(clamp(v, 0.0, 1.0)) * 0.72, aa = 0.7 * 1080.0 / (p_size * u_res.y);
    return 1.0 - smoothstep(R - aa, R + aa, r);
  }
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float k = dots(uv, p_angle, 1.0 - luma(c.rgb));
    vec3 inks = 1.0 - vec3(dots(uv, p_angle + 15.0, 1.0 - c.r), dots(uv, p_angle + 75.0, 1.0 - c.g), dots(uv, p_angle, 1.0 - c.b));
    return vec4(mix(vec3(1.0 - k), inks, p_tint / 100.0) * c.a, c.a);
  }
  `
})
