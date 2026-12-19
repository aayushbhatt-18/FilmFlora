import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Tunnel zoom with lens distortion. */
export default defineTransition({
  id: 'warp-zoom',
  name: 'Warp Zoom',
  category: 'Zoom',
  params: { strength: num('Strength', 0, 100, 60) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 d = uv - 0.5;
    float k = p_strength / 100.0, r = dot(d, d) * 4.0;
    vec4 a = Am(0.5 + d * mix(1.0, 0.25 + r * k, p)), b = Bm(0.5 + d * mix(1.0 + k * 2.0 * (1.0 + r), 1.0, p));
    return mix(a, b, smoothstep(0.3, 0.7, p));
  }
  `
})
