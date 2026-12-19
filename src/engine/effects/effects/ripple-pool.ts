import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Circular ripples spreading from a point. */
export default defineEffect({
  id: 'ripple-pool',
  name: 'Ripple Pool',
  category: 'Distortion',
  params: {
    amplitude: num('Amplitude', 0, 100, 22, 1, 'px'),
    frequency: num('Rings', 1, 40, 14),
    speed: num('Speed', 0, 100, 40),
    centerX: num('Center X', 0, 100, 50, 1, '%'),
    centerY: num('Center Y', 0, 100, 50, 1, '%')
  },
  thumbnail: { time: 0.5 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 k = vec2(ratio(), 1.0), d = (uv - vec2(p_centerX, p_centerY) / 100.0) * k;
    float r = length(d), w = sin(r * p_frequency * TAU - u_time * p_speed / 6.0);
    vec4 c = srcM(uv + d / max(r, 1e-5) * w * px(p_amplitude));
    return vec4(c.rgb * (1.0 + 0.12 * w * min(1.0, p_amplitude / 20.0)), c.a);
  }
  `
})
