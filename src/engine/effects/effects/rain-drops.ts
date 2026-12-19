import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Streaks of rain in three depths. */
export default defineEffect({
  id: 'rain-drops',
  name: 'Rain Drops',
  category: 'Overlay',
  params: { amount: num('Amount', 0, 100, 55), speed: num('Speed', 10, 100, 60), angle: num('Wind Angle', -45, 45, 10, 1, '°'), gloom: num('Gloom', 0, 100, 25) },
  thumbnail: { time: 0.5 },
  css: 'saturate(0.8) brightness(0.92)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    c.rgb = mix(c.rgb, mix(vec3(luma(c.rgb)), c.rgb, 0.5) * vec3(0.72, 0.8, 0.92), p_gloom / 100.0);
    float s = 0.0;
    vec2 q0 = rot(radians(p_angle)) * ((uv - 0.5) * vec2(ratio(), 1.0));
    for (int i = 0; i < 3; i++) {
      float z = 1.0 + float(i) * 0.7;
      vec2 q = q0 * vec2(46.0, 2.6) * z;
      float col = floor(q.x);
      q.y -= u_time * p_speed / 14.0 * (0.8 + 0.4 * hash(col + z * 13.0)) + hash(col * 1.7 + z) * 10.0;
      vec2 h = hash2(vec2(col, floor(q.y)) + z * 7.0);
      float y = fract(q.y), x = abs(fract(q.x) - 0.2 - 0.6 * h.x);
      s += step(h.y, p_amount / 100.0 * 0.6) * (1.0 - smoothstep(0.0, 0.07, x)) * smoothstep(0.35, 0.95, y) * (1.0 - smoothstep(0.97, 1.0, y)) / z;
    }
    return vec4(c.rgb + vec3(0.75, 0.85, 1.0) * s * 0.45, c.a);
  }
  `
})
