import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Horizontal bands jump sideways, with static on the tears. */
export default defineEffect({
  id: 'signal-tear',
  name: 'Signal Tear',
  category: 'Glitch',
  params: { amount: num('Amount', 0, 100, 40), bands: num('Bands', 2, 60, 18), speed: num('Speed', 1, 30, 10, 1, '/s') },
  thumbnail: { time: 0.3 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float beat = floor(u_time * p_speed);
    float band = floor(uv.y * p_bands + hash(beat) * 4.0);
    float r = hash(vec2(band, beat));
    float on = step(1.0 - p_amount / 100.0 * 0.7, r);
    float shift = (hash(vec2(band, beat + 9.0)) - 0.5) * 0.3 * on;
    vec4 c = srcM(uv + vec2(shift, 0));
    float e = abs(shift) * 0.25;
    c.r = srcM(uv + vec2(shift + e, 0)).r;
    c.b = srcM(uv + vec2(shift - e, 0)).b;
    float line = step(0.985, hash(vec2(floor(uv.y * u_res.y / 2.0), beat))) * on;
    return vec4(mix(c.rgb, vec3(hash(uv * u_res + beat)), line * 0.7), c.a);
  }
  `
})
