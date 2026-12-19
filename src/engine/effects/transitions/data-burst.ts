import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Blocks flip to the new picture in bursts. */
export default defineTransition({
  id: 'data-burst',
  name: 'Data Burst',
  category: 'Glitch',
  params: { size: num('Block Size', 20, 300, 110, 5, 'px') },
  easing: 'linear',
  thumbnail: { progress: 0.5 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 cell = floor(uv / px(p_size)), big = floor(cell / 3.0);
    float when = 0.1 + 0.7 * (0.6 * hash(big) + 0.4 * hash(cell));
    float near_ = bell(clamp((p - when + 0.08) / 0.16, 0.0, 1.0));
    vec2 q = uv + (hash2(cell + floor(p * 20.0)) - 0.5) * 0.12 * near_;
    vec4 c = p > when ? Bm(q) : Am(q);
    c.rgb = mix(c.rgb, vec3(hash(cell), 0.9, 0.8) * c.a, near_ * 0.35);
    return c;
  }
  `
})
