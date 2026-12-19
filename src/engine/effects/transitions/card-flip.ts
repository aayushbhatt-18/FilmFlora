import { bool, color } from '../../propSpec'
import { defineTransition } from '../define'

/** Turns over like a card with the new picture on its back. */
export default defineTransition({
  id: 'card-flip',
  name: 'Card Flip',
  category: '3D',
  params: { vertical: bool('Vertical'), back: color('Background', '#000000') },
  easing: 'easeInOut',
  thumbnail: { progress: 0.35 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 s = toC(uv), box = vec2(ratio(), 1.0) * 0.5;
    bool v = p_vertical > 0.5;
    if (v) { s = s.yx; box = box.yx; }
    s *= 1.0 + 0.3 * bell(p);
    float a = p * PI;
    vec3 h = planeHit(s, vec3(0), vec3(cos(a), 0.0, sin(a)), 2.2);
    vec4 bg = vec4(p_back, 1.0) * max(A(uv).a, B(uv).a) * bell(p);
    if (h.z <= 0.0 || abs(h.x) > box.x + 1e-4 || abs(h.y) > box.y + 1e-4) return bg;
    if (p >= 0.5) h.x = -h.x;
    vec2 q = clamp(toUv(v ? h.yx : h.xy), 0.0, 1.0);
    vec4 c = p < 0.5 ? A(q) : B(q);
    c.rgb *= 1.0 - 0.5 * bell(p);
    return c + bg * (1.0 - c.a);
  }
  `
})
