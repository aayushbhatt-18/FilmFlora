import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Red and blue channels slide apart. */
export default defineEffect({
  id: 'rgb-drift',
  name: 'RGB Drift',
  category: 'Glitch',
  popular: true,
  params: { distance: num('Distance', 0, 100, 18, 1, 'px'), angle: num('Angle', -180, 180, 0, 1, '°'), jitter: num('Jitter', 0, 100, 40) },
  thumbnail: { time: 0.4 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float beat = floor(u_time * 12.0);
    float k = 1.0 + p_jitter / 100.0 * (hash(beat) * 2.0 - 1.0);
    vec2 d = rot(radians(p_angle)) * vec2(1, 0) * px(p_distance) * k;
    vec4 c = src(uv), r = src(uv + d), b = src(uv - d);
    return vec4(r.r, c.g, b.b, max(c.a, max(r.a, b.a)));
  }
  `
})
