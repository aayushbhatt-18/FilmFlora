import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Slides in, overshoots and settles. */
export default defineTransition({
  id: 'elastic-slide',
  name: 'Elastic Slide',
  category: 'Slide',
  params: { bounce: num('Bounce', 0, 100, 50) },
  easing: 'linear',
  thumbnail: { progress: 0.18 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    // Damped spring that starts at 0 and lands on 1.
    float s = 1.0 - exp(-7.0 * p) * cos(p * p_bounce / 100.0 * 16.0) * (1.0 - p);
    float x = uv.x + s;
    if (x < 1.0) return A(vec2(x, uv.y));
    return Bm(vec2(x - 1.0, uv.y));
  }
  `
})
