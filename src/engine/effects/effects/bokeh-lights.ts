import { num, color } from '../../propSpec'
import { defineEffect } from '../define'

/** Out-of-focus lights floating over the picture. */
export default defineEffect({
  id: 'bokeh-lights',
  name: 'Bokeh Lights',
  category: 'Light',
  params: {
    amount: num('Amount', 0, 100, 50),
    size: num('Size', 10, 100, 45),
    speed: num('Speed', 0, 100, 25),
    tone: color('Color', '#FFD08A')
  },
  thumbnail: { time: 1 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    vec2 k = vec2(ratio(), 1.0);
    vec3 l = vec3(0.0);
    for (int i = 0; i < 24; i++) {
      float n = float(i);
      if (n >= p_amount * 0.24) break;
      vec2 h = hash2(vec2(n, 3.0));
      float t = u_time * p_speed / 600.0 * (0.4 + h.x);
      vec2 pos = vec2(fract(h.x + 0.08 * sin(t * 6.0 + n)), 1.15 - 1.3 * fract(h.y + t));
      float r = p_size / 100.0 * 0.16 * (0.4 + hash(n + 7.0));
      float d = length((uv - pos) * k);
      float disc = (1.0 - smoothstep(r * 0.9, r, d)) * (0.55 + 0.45 * smoothstep(r * 0.6, r, d));
      float tw = 0.6 + 0.4 * sin(u_time * (0.8 + h.y) + n * 2.0);
      l += mix(p_tone, vec3(1.0, 0.6, 0.75), hash(n + 2.0) * 0.5) * disc * tw * 0.35;
    }
    return vec4(1.0 - (1.0 - c.rgb) * (1.0 - clamp(l, 0.0, 1.0)), c.a);
  }
  `
})
