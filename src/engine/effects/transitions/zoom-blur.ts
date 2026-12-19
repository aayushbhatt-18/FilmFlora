import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Streaks toward the centre and back out. */
export default defineTransition({
  id: 'zoom-blur',
  name: 'Zoom Blur',
  category: 'Zoom',
  params: { strength: num('Strength', 0, 100, 60) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float b = p_strength / 100.0 * 0.9 * bell(p), j = hash(uv * u_res) * bell(p), m = smoothstep(0.3, 0.7, p);
    vec4 c = vec4(0.0);
    for (int i = 0; i < 24; i++) {
      vec2 q = 0.5 + (uv - 0.5) * (1.0 - b * (float(i) + j) / 24.0);
      c += mix(A(q), B(q), m);
    }
    return c / 24.0;
  }
  `
})
