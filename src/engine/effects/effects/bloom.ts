import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Only highlights bleed light. */
export default defineEffect({
  id: 'bloom',
  name: 'Bloom',
  category: 'Light',
  params: { threshold: num('Threshold', 0, 100, 60), radius: num('Radius', 0, 100, 34, 1, 'px'), intensity: num('Intensity', 0, 200, 90, 1, '%') },
  passes: 3,
  thumbnail: { time: 0 },
  css: 'brightness(1.08) contrast(1.05)',
  glsl: /* glsl */ `
  vec4 bright(vec4 c) { float t = p_threshold / 100.0; return vec4(c.rgb * smoothstep(t, t + 0.2, luma(c.rgb)), c.a); }
  vec4 effect(vec2 uv) {
    if (u_pass == 0) {
      // Threshold and horizontal blur in one go.
      float s = max(0.3, p_radius * u_res.y / 1080.0), stride = max(1.0, s * 2.6 / 24.0), w = 1.0;
      vec4 sum = bright(src(uv));
      for (int i = 1; i <= 24; i++) {
        float x = float(i) * stride, k = exp(-x * x / (2.0 * s * s));
        vec2 d = vec2(x / u_res.x, 0);
        sum += k * (bright(src(uv + d)) + bright(src(uv - d)));
        w += 2.0 * k;
      }
      return sum / w;
    }
    if (u_pass == 1) return gauss(uv, vec2(0, 1), p_radius);
    vec4 c = orig(uv);
    return vec4(c.rgb + src(uv).rgb * p_intensity / 100.0, c.a);
  }
  `
})
