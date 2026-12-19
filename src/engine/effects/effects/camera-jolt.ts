import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Hand-held shake; the picture is enlarged just enough to hide its edges. */
export default defineEffect({
  id: 'camera-jolt',
  name: 'Camera Jolt',
  category: 'Shake',
  popular: true,
  params: { amount: num('Amount', 0, 100, 35), speed: num('Speed', 1, 100, 45), roll: num('Rotation', 0, 100, 30) },
  thumbnail: { time: 0.35 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float t = u_time * p_speed * 0.25, a = p_amount / 100.0;
    vec2 move = (vec2(vnoise(vec2(t, 1.0)), vnoise(vec2(t, 9.0))) - 0.5) * a * 0.12;
    float ang = (vnoise(vec2(t * 0.8, 17.0)) - 0.5) * a * p_roll / 100.0 * 0.22;
    vec2 k = vec2(ratio(), 1.0);
    vec2 d = rot(ang) * ((uv - 0.5) * k) / (1.0 + a * 0.16);
    return srcM(d / k + 0.5 + move);
  }
  `
})
