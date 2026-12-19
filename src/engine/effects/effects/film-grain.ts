import { num, bool } from '../../propSpec'
import { defineEffect } from '../define'

/** Fine moving grain, strongest in the mid-tones. */
export default defineEffect({
  id: 'film-grain',
  name: 'Film Grain',
  category: 'Retro',
  params: { amount: num('Amount', 0, 100, 35), size: num('Grain Size', 1, 10, 2, 0.5, 'px'), colored: bool('Colored Grain') },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float f = floor(u_time * 24.0);
    vec2 g = uv / px(p_size) + hash(f) * 311.0;
    vec3 n = vec3(vnoise(g), vnoise(g + 71.3), vnoise(g + 143.9)) + vec3(hash(floor(g)), hash(floor(g) + 5.0), hash(floor(g) + 9.0)) - 1.0;
    if (p_colored < 0.5) n = n.rrr;
    float l = luma(c.rgb), k = 0.35 + 0.65 * (1.0 - abs(l * 2.0 - 1.0));
    return vec4(c.rgb + n * k * p_amount / 100.0 * 0.28 * c.a, c.a);
  }
  `
})
