import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** The film overheats and burns through. */
export default defineTransition({
  id: 'burnout',
  name: 'Burnout',
  category: 'Film Burn',
  params: { glow: num('Glow', 0, 100, 70), scale: num('Scale', 1, 10, 3, 0.5) },
  easing: 'linear',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float n = fbm(toC(uv) * p_scale + 11.0) * 0.75 + 0.25 * length(toC(uv)), e = mix(-0.12, 1.15, p), d = n - e;
    if (d < 0.0) return B(uv);
    vec4 a = A(uv);
    float heat = exp(-d * 22.0) * smoothstep(0.0, 0.06, p);
    a.rgb = mix(a.rgb, a.rgb * vec3(0.25, 0.1, 0.05), smoothstep(0.0, 1.0, heat * 1.2));
    a.rgb += (vec3(1.0, 0.45, 0.08) * heat * heat + vec3(1.0, 0.9, 0.6) * exp(-d * 90.0) * smoothstep(0.0, 0.06, p)) * p_glow / 70.0 * a.a;
    return a;
  }
  `
})
