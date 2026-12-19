import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Torn bands and static between the pictures. */
export default defineTransition({
  id: 'signal-break',
  name: 'Signal Break',
  category: 'Glitch',
  popular: true,
  params: { strength: num('Strength', 0, 100, 60), bands: num('Bands', 4, 60, 18) },
  easing: 'linear',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float e = bell(p) * p_strength / 100.0, t = floor(p * 18.0), band = floor(uv.y * p_bands);
    float h = hash(vec2(band, t)), on = step(1.0 - e * 0.9, h);
    vec2 q = uv + vec2((hash(vec2(band, t + 5.0)) - 0.5) * 0.5 * on, 0);
    // Every band switches at its own moment.
    float m = step(0.2 + 0.6 * hash(band * 3.1), p);
    vec4 c = mix(Am(q), Bm(q), m), r = mix(Am(q + vec2(0.02 * e, 0)), Bm(q + vec2(0.02 * e, 0)), m);
    c.r = r.r;
    c.rgb = mix(c.rgb, vec3(hash(floor(uv * u_res / 2.0) + t)) * c.a, step(1.0 - e * 0.12, hash(vec2(band + 9.0, t))) * 0.8);
    return c;
  }
  `
})
