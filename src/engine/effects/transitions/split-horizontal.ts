import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** The old picture parts up and down. */
export default defineTransition({
  id: 'split-horizontal',
  name: 'Split Horizontal',
  category: 'Split',
  params: { line: num('Glow Line', 0, 100, 30) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float h = p * 0.5, s = uv.y < 0.5 ? -1.0 : 1.0, d = abs(uv.y - 0.5);
    vec4 c = d < h ? B(uv) : A(uv - vec2(0, s * h));
    c.rgb += p_line / 100.0 * exp(-abs(d - h) * 160.0) * bell(p) * c.a;
    return c;
  }
  `
})
