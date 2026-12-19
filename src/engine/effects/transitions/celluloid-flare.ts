import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Over-exposed end of a film roll. */
export default defineTransition({
  id: 'celluloid-flare',
  name: 'Celluloid Flare',
  category: 'Film Burn',
  params: { strength: num('Strength', 0, 100, 80) },
  easing: 'linear',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float t = floor(p * 24.0), e = bell(p) * p_strength / 100.0;
    vec2 w = vec2(0, (hash(t) - 0.5) * 0.04) * e;
    vec4 c = mix(Am(uv + w), Bm(uv + w), step(0.5, p + (hash(t + 3.0) - 0.5) * 0.15 * bell(p)));
    float l = (1.0 - smoothstep(0.1, 0.75, uv.x * 0.6 + fbm(vec2(uv.y * 2.0, t * 0.35)) * 0.7)) + 0.5 * e;
    vec3 burn = mix(vec3(1.0, 0.28, 0.05), vec3(1.0, 0.93, 0.7), clamp(l * e, 0.0, 1.0));
    c.rgb = mix(c.rgb, burn * c.a, clamp(l * e * 1.3, 0.0, 1.0));
    return c;
  }
  `
})
