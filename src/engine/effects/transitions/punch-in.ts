import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Fast zoom through the cut. */
export default defineTransition({
  id: 'punch-in',
  name: 'Punch In',
  category: 'Zoom',
  popular: true,
  params: { strength: num('Zoom', 10, 400, 120, 1, '%'), blur: num('Blur', 0, 100, 40) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float k = p_strength / 100.0, b = p_blur / 100.0 * 0.25 * bell(p);
    vec4 a = vec4(0.0), c = vec4(0.0);
    for (int i = 0; i < 14; i++) {
      vec2 d = (uv - 0.5) * (1.0 - b * float(i) / 13.0);
      a += A(0.5 + d / (1.0 + k * p));
      c += Bm(0.5 + d * (1.0 + k * (1.0 - p) * 0.5));
    }
    return mix(a, c, smoothstep(0.35, 0.65, p)) / 14.0;
  }
  `
})
