import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Slow specks drifting in the light. */
export default defineEffect({
  id: 'dust-motes',
  name: 'Dust Motes',
  category: 'Overlay',
  popular: true,
  params: { amount: num('Amount', 0, 100, 50), size: num('Size', 1, 20, 5, 0.5, 'px'), speed: num('Speed', 0, 100, 25) },
  thumbnail: { time: 1 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float s = 0.0;
    for (int i = 0; i < 3; i++) {
      float z = 1.0 + float(i) * 0.6, cells = 9.0 * z;
      vec2 q = uv * vec2(ratio(), 1.0) * cells;
      q += vec2(sin(u_time * 0.2 + z * 4.0), -0.4) * u_time * p_speed / 60.0 / z;
      vec2 id = floor(q), h = hash2(id + z * 31.0);
      float r = p_size / 1080.0 * cells * (0.4 + h.x) / z;
      float d = length(fract(q) - 0.2 - 0.6 * h);
      s += step(h.y, p_amount / 100.0) * (1.0 - smoothstep(0.0, r, d)) * (0.5 + 0.5 * sin(u_time * (1.0 + h.x * 2.0) + h.y * 40.0));
    }
    return vec4(c.rgb + vec3(1.0, 0.95, 0.85) * s * 0.8, c.a);
  }
  `
})
