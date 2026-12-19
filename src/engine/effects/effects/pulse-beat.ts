import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** The picture punches in on every beat. */
export default defineEffect({
  id: 'pulse-beat',
  name: 'Pulse Beat',
  category: 'Shake',
  params: { bpm: num('Tempo', 30, 220, 120, 1, 'bpm'), amount: num('Amount', 0, 100, 35), flash: num('Flash', 0, 100, 10) },
  thumbnail: { time: 0.04 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float k = exp(-fract(u_time * p_bpm / 60.0) * 5.0);
    vec4 c = src((uv - 0.5) / (1.0 + k * p_amount / 100.0 * 0.35) + 0.5);
    return vec4(c.rgb * (1.0 + k * p_flash / 100.0), c.a);
  }
  `
})
