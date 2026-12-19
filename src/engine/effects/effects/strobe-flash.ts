import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** White flashes at a steady rate. Rates above 3 per second can affect photosensitive viewers. */
export default defineEffect({
  id: 'strobe-flash',
  name: 'Strobe Flash',
  category: 'Light',
  params: { rate: num('Rate', 0.5, 12, 2, 0.5, '/s'), amount: num('Brightness', 0, 100, 70), decay: num('Decay', 1, 100, 35) },
  thumbnail: { time: 0.05 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float f = exp(-fract(u_time * p_rate) * 300.0 / p_decay / p_rate * 0.6);
    return vec4(mix(c.rgb, vec3(c.a), f * p_amount / 100.0), c.a);
  }
  `
})
