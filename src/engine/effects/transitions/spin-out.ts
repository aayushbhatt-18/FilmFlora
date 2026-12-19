import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** The old picture spins away and shrinks, revealing the new one. */
export default defineTransition({
  id: 'spin-out',
  name: 'Spin Out',
  category: 'Spin',
  params: { turns: num('Turns', 0.25, 4, 1, 0.25) },
  easing: 'easeIn',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float s = 1.0 - p;
    vec4 b = B(uv);
    b.rgb *= mix(0.45, 1.0, p);
    if (s < 0.004) return B(uv);
    if (p <= 0.0) return A(uv);
    vec4 a = A(toUv(rot(p * p_turns * TAU) * toC(uv) / s));
    return a + b * (1.0 - a.a);
  }
  `
})
