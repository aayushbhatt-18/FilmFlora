import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Colour fringes that grow toward the edges, like a cheap lens. */
export default defineEffect({
  id: 'chromatic-fringe',
  name: 'Chromatic Fringe',
  category: 'Lens',
  popular: true,
  params: { amount: num('Amount', 0, 100, 35), falloff: num('Edge Falloff', 0, 100, 60) },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 d = uv - 0.5;
    float k = p_amount / 100.0 * 0.05 * mix(1.0, smoothstep(0.0, 0.7, length(d)), p_falloff / 100.0);
    vec4 c = src(uv);
    vec3 sum = vec3(0.0), w = vec3(0.0);
    // Walk through the spectrum so the fringe is a smooth rainbow, not three copies.
    for (int i = 0; i < 12; i++) {
      float t = float(i) / 11.0;
      vec3 m = clamp(vec3(1.0 - 2.0 * t, 1.0 - abs(2.0 * t - 1.0), 2.0 * t - 1.0), 0.0, 1.0);
      sum += src(0.5 + d * (1.0 + (0.5 - t) * 2.0 * k)).rgb * m;
      w += m;
    }
    return vec4(sum / w, c.a);
  }
  `
})
