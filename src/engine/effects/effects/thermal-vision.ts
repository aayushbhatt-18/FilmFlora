import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Heat-camera colours from brightness. */
export default defineEffect({
  id: 'thermal-vision',
  name: 'Thermal Vision',
  category: 'Stylize',
  params: { shift: num('Temperature', -50, 50, 0), noise: num('Sensor Noise', 0, 100, 20) },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float l = luma(c.rgb) + p_shift / 100.0 + (hash(floor(uv / px(4.0)) + floor(u_time * 24.0)) - 0.5) * p_noise / 500.0;
    l = clamp(l, 0.0, 1.0);
    vec3 h = mix(vec3(0.02, 0.0, 0.2), vec3(0.45, 0.0, 0.6), smoothstep(0.0, 0.25, l));
    h = mix(h, vec3(0.95, 0.2, 0.2), smoothstep(0.25, 0.5, l));
    h = mix(h, vec3(1.0, 0.75, 0.1), smoothstep(0.5, 0.78, l));
    h = mix(h, vec3(1.0, 1.0, 0.9), smoothstep(0.78, 1.0, l));
    return vec4(h * c.a, c.a);
  }
  `
})
