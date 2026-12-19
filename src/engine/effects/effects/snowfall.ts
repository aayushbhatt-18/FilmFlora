import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Falling flakes in five depths. */
export default defineEffect({
  id: 'snowfall',
  name: 'Snowfall',
  category: 'Overlay',
  params: { amount: num('Amount', 0, 100, 60), size: num('Flake Size', 1, 30, 9, 0.5, 'px'), speed: num('Speed', 5, 100, 30), wind: num('Wind', -100, 100, 15) },
  thumbnail: { time: 1 },
  css: 'brightness(1.08) saturate(0.85)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float s = 0.0;
    for (int i = 0; i < 5; i++) {
      float z = 1.0 + float(i) * 0.55, cells = 6.0 * z;
      vec2 q = uv * vec2(ratio(), 1.0) * cells;
      q.y -= u_time * p_speed / 12.0;
      q.x += sin(u_time * 0.7 + z * 3.0 + floor(q.y) * 1.3) * 0.25 - u_time * p_wind / 40.0;
      vec2 id = floor(q), h = hash2(id + z * 17.0);
      float r = p_size / 1080.0 * 6.0 * (0.5 + 0.7 * h.x);
      s += step(h.y, p_amount / 100.0) * (1.0 - smoothstep(r * 0.25, r, length(fract(q) - 0.25 - 0.5 * h))) / sqrt(z);
    }
    return vec4(c.rgb + vec3(min(s, 1.0) * 0.9), c.a);
  }
  `
})
