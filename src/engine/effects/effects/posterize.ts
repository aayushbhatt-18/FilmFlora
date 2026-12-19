import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Few tones per channel. */
export default defineEffect({
  id: 'posterize',
  name: 'Posterize',
  category: 'Stylize',
  params: { levels: num('Levels', 2, 16, 4), gamma: num('Balance', 20, 200, 100, 1, '%') },
  thumbnail: { time: 0 },
  css: 'contrast(1.6) saturate(1.3)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    vec3 s = c.a > 0.0 ? c.rgb / c.a : vec3(0.0);
    float g = p_gamma / 100.0;
    s = pow(floor(pow(s, vec3(g)) * (p_levels - 1.0) + 0.5) / (p_levels - 1.0), vec3(1.0 / g));
    return vec4(s * c.a, c.a);
  }
  `
})
