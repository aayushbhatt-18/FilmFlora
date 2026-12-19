import { num, color } from '../../propSpec'
import { defineTransition } from '../define'

/** A warm light leak washes over the cut. */
export default defineTransition({
  id: 'amber-flash',
  name: 'Amber Flash',
  category: 'Light Leak',
  params: { tone: color('Color', '#FFA94D'), strength: num('Strength', 0, 100, 80) },
  easing: 'linear',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float n = fbm(uv * vec2(2.0, 1.2) + p * 1.4);
    float l = bell(p) * smoothstep(0.15, 0.85, n + 0.35 * (1.0 - abs(uv.x - p) * 1.6)) * p_strength / 100.0 * 1.6;
    vec4 c = mix(A(uv), B(uv), smoothstep(0.3, 0.7, p));
    c.rgb += (p_tone + vec3(0.15, 0.05, 0.0) * n) * l * c.a;
    return c;
  }
  `
})
