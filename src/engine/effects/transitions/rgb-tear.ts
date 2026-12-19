import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Colour channels race past each other. */
export default defineTransition({
  id: 'rgb-tear',
  name: 'RGB Tear',
  category: 'Glitch',
  params: { distance: num('Distance', 0, 100, 40) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float d = p_distance / 100.0 * 0.35 * bell(p);
    float n = (vnoise(vec2(uv.y * 24.0, floor(p * 14.0))) - 0.5) * d;
    vec4 r = mix(Am(uv + vec2(d + n, 0)), Bm(uv + vec2(d + n, 0)), smoothstep(0.2, 0.6, p));
    vec4 g = mix(Am(uv + vec2(n, 0)), Bm(uv + vec2(n, 0)), smoothstep(0.3, 0.7, p));
    vec4 b = mix(Am(uv - vec2(d - n, 0)), Bm(uv - vec2(d - n, 0)), smoothstep(0.4, 0.8, p));
    return vec4(r.r, g.g, b.b, max(r.a, max(g.a, b.a)));
  }
  `
})
