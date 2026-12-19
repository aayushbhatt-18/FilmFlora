import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Streaks along one direction. */
export default defineTransition({
  id: 'directional-blur',
  name: 'Directional Blur',
  category: 'Blur',
  params: { angle: num('Angle', -90, 90, 0, 1, '°'), length: num('Length', 5, 100, 45) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 d = vec2(cos(radians(p_angle)), sin(radians(p_angle))) * p_length / 100.0 * bell(p) / vec2(ratio(), 1.0);
    float m = smoothstep(0.25, 0.75, p);
    vec4 c = vec4(0.0);
    for (int i = 0; i < 28; i++) {
      vec2 q = uv + d * (float(i) / 27.0 - 0.5);
      c += mix(Am(q), Bm(q), m);
    }
    return c / 28.0;
  }
  `
})
