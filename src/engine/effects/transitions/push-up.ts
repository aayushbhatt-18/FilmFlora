import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** The new picture pushes the old one out at the top, with motion blur. */
export default defineTransition({
  id: 'push-up',
  name: 'Push Up',
  category: 'Slide',
  params: { blur: num('Motion Blur', 0, 100, 40) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 at(vec2 uv, float p) { uv.y += p; return uv.y < 1.0 ? A(uv) : B(uv - vec2(0, 1)); }
  vec4 transition(vec2 uv, float p) {
    float b = p_blur / 100.0 * 0.16 * bell(p);
    vec4 c = vec4(0.0);
    for (int i = 0; i < 12; i++) c += at(uv, clamp(p + (float(i) / 11.0 - 0.5) * b, 0.0, 1.0));
    return c / 12.0;
  }
  `
})
