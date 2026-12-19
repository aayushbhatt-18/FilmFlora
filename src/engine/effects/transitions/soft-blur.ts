import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Defocus, swap, refocus. */
export default defineTransition({
  id: 'soft-blur',
  name: 'Soft Blur',
  category: 'Blur',
  params: { radius: num('Radius', 5, 150, 60, 1, 'px') },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 r = px(p_radius) * bell(p);
    float m = smoothstep(0.25, 0.75, p);
    vec4 c = vec4(0.0);
    for (int i = 0; i < 48; i++) {
      float a = float(i) * 2.39996;
      vec2 q = uv + vec2(cos(a), sin(a)) * r * sqrt(float(i) / 48.0);
      c += mix(Am(q), Bm(q), m);
    }
    return c / 48.0;
  }
  `
})
