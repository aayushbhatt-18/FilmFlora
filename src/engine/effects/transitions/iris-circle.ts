import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** A circle opens from a point. */
export default defineTransition({
  id: 'iris-circle',
  name: 'Iris Circle',
  category: 'Shape',
  popular: true,
  params: { centerX: num('Center X', 0, 100, 50, 1, '%'), centerY: num('Center Y', 0, 100, 50, 1, '%'), softness: num('Softness', 0, 100, 3) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 k = vec2(ratio(), 1.0), c = vec2(p_centerX, p_centerY) / 100.0;
    float far = length(max(c, 1.0 - c) * k), s = max(0.002, p_softness / 100.0 * 0.5), e = mix(-s, far + s, p);
    return mix(A(uv), B(uv), 1.0 - smoothstep(e - s, e + s, length((uv - c) * k)));
  }
  `
})
