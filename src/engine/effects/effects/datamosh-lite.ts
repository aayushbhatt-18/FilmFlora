import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Blocks of the picture stick and slide as in a broken stream. */
export default defineEffect({
  id: 'datamosh-lite',
  name: 'Datamosh Lite',
  category: 'Glitch',
  params: { amount: num('Amount', 0, 100, 45), size: num('Block Size', 8, 200, 60, 1, 'px'), speed: num('Speed', 1, 30, 8, 1, '/s') },
  thumbnail: { time: 0.5 },
  css: 'contrast(1.2)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float beat = floor(u_time * p_speed);
    vec2 cell = floor(uv / px(p_size));
    float on = step(1.0 - p_amount / 100.0 * 0.6, hash(cell + beat * 3.7));
    vec2 move = (hash2(floor(cell / 3.0) + beat) - 0.5) * 0.25 * on;
    vec4 c = srcM(uv + move);
    vec4 shifted = srcM(uv + move + px(10.0) * on);
    c.rgb = mix(c.rgb, vec3(shifted.r, c.g, c.b), on);
    return c;
  }
  `
})
