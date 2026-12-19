import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Blur along rays from a centre point. */
export default defineEffect({
  id: 'zoom-streak',
  name: 'Zoom Streak',
  category: 'Blur',
  params: { amount: num('Amount', 0, 100, 30), centerX: num('Center X', 0, 100, 50, 1, '%'), centerY: num('Center Y', 0, 100, 50, 1, '%') },
  thumbnail: { time: 0 },
  css: 'blur(3px)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 c = vec2(p_centerX, p_centerY) / 100.0;
    float jitter = hash(uv * u_res);
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 28; i++) sum += src(c + (uv - c) * (1.0 - p_amount / 100.0 * 0.5 * (float(i) + jitter) / 28.0));
    return sum / 28.0;
  }
  `
})
