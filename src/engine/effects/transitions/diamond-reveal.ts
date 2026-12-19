import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** A field of diamonds grows until it covers the frame. */
export default defineTransition({
  id: 'diamond-reveal',
  name: 'Diamond Reveal',
  category: 'Shape',
  params: { count: num('Diamonds', 1, 24, 8), sweep: num('Sweep', 0, 100, 50) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 q = toC(uv) * p_count, f = abs(fract(q) - 0.5);
    float w = p_sweep / 100.0, t = p * (1.0 + w) - w * uv.x;
    return f.x + f.y < clamp(t, 0.0, 1.0) * 1.02 - 0.01 ? B(uv) : A(uv);
  }
  `
})
