import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** The pictures melt into each other along flowing noise. */
export default defineTransition({
  id: 'liquid-warp',
  name: 'Liquid Warp',
  category: 'Warp',
  params: { strength: num('Strength', 0, 100, 50), scale: num('Scale', 1, 12, 4, 0.5) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 n = vec2(fbm(uv * p_scale + p), fbm(uv * p_scale + 40.0 - p)) - 0.47;
    float k = p_strength / 100.0, m = clamp(p * 1.8 - 0.4 + n.x * 1.4 * bell(p), 0.0, 1.0);
    return mix(Am(uv + n * k * p), Bm(uv + n * k * (p - 1.0)), smoothstep(0.0, 1.0, m));
  }
  `
})
