import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** A heart opens from the middle. */
export default defineTransition({
  id: 'heart-iris',
  name: 'Heart Iris',
  category: 'Shape',
  params: { softness: num('Softness', 0, 100, 2) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.35 },
  glsl: /* glsl */ `
  // Distance-like heart field: 0 on the outline of a heart about 1 unit tall, growing outward.
  float heart(vec2 c) {
    c = vec2(abs(c.x), -c.y + 0.5);
    float d = c.x + c.y > 1.0 ? length(c - vec2(0.25, 0.75)) - 0.35355 : sqrt(min(dot(c - vec2(0, 1), c - vec2(0, 1)), dot(c - 0.5 * max(c.x + c.y, 0.0), c - 0.5 * max(c.x + c.y, 0.0)))) * sign(c.x - c.y);
    return d;
  }
  vec4 transition(vec2 uv, float p) {
    if (p <= 0.0) return A(uv);
    float size = 4.6 * ratio() * p * p + 0.001, s = max(0.002, p_softness / 100.0 * 0.3);
    return mix(B(uv), A(uv), smoothstep(-s, s, heart(toC(uv) / size) * size) * (1.0 - smoothstep(0.95, 1.0, p)));
  }
  `
})
