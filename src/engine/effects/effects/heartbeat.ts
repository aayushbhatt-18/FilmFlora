import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Two quick throbs, then a rest. */
export default defineEffect({
  id: 'heartbeat',
  name: 'Heartbeat',
  category: 'Shake',
  params: { bpm: num('Heart Rate', 30, 200, 72, 1, 'bpm'), amount: num('Amount', 0, 100, 40), red: num('Red Edge', 0, 100, 35) },
  thumbnail: { time: 0.06 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float t = fract(u_time * p_bpm / 60.0);
    float a = (t - 0.08) * 16.0, b = (t - 0.32) * 14.0;
    float k = exp(-a * a) + 0.7 * exp(-b * b);
    vec4 c = src((uv - 0.5) / (1.0 + k * p_amount / 100.0 * 0.22) + 0.5);
    float edge = smoothstep(0.3, 0.8, length(uv - 0.5)) * k * p_red / 100.0;
    return vec4(mix(c.rgb, vec3(0.75, 0.02, 0.06) * c.a, clamp(edge, 0.0, 1.0)), c.a);
  }
  `
})
