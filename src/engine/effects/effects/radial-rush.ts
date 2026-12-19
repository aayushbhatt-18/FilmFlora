import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Blur along circles around a centre point. */
export default defineEffect({
  id: 'radial-rush',
  name: 'Radial Rush',
  category: 'Blur',
  params: { amount: num('Amount', 0, 100, 35), centerX: num('Center X', 0, 100, 50, 1, '%'), centerY: num('Center Y', 0, 100, 50, 1, '%') },
  thumbnail: { time: 0 },
  css: 'blur(2px)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 k = vec2(ratio(), 1.0), c = vec2(p_centerX, p_centerY) / 100.0 * k;
    vec2 d = uv * k - c;
    float spread = p_amount / 100.0 * 0.35, jitter = hash(uv * u_res) - 0.5;
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 28; i++) sum += srcM((c + rot(((float(i) + jitter) / 27.0 - 0.5) * spread) * d) / k);
    return sum / 28.0;
  }
  `
})
