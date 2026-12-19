import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Four quarters fly to the corners. */
export default defineTransition({
  id: 'quad-split',
  name: 'Quad Split',
  category: 'Split',
  params: { spin: num('Spin', -90, 90, 0, 1, '°') },
  easing: 'easeIn',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec4 b = B(uv);
    if (p <= 0.0) return A(uv);
    for (int i = 0; i < 4; i++) {
      vec2 s = vec2(i % 2 == 0 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0), c = 0.5 + s * 0.25;
      vec2 q = toUv(rot(radians(p_spin) * p) * toC(uv - s * p * 0.75 - c + 0.5)) - 0.5 + c;
      if (all(lessThanEqual(abs(q - c), vec2(0.25)))) { vec4 a = A(q); return a + b * (1.0 - a.a); }
    }
    return b;
  }
  `
})
