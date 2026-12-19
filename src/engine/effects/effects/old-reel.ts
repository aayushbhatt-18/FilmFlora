import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Silent-era film: sepia, flicker, scratches and dust. */
export default defineEffect({
  id: 'old-reel',
  name: 'Old Reel',
  category: 'Retro',
  params: { sepia: num('Sepia', 0, 100, 80), flicker: num('Flicker', 0, 100, 40), scratches: num('Scratches', 0, 100, 50), vignette: num('Vignette', 0, 100, 60) },
  thumbnail: { time: 0.7 },
  css: 'sepia(0.8) contrast(1.15)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float f = floor(u_time * 16.0);
    vec4 c = srcM(uv + vec2(0, (hash(f) - 0.5) * 0.006));
    float l = luma(c.rgb);
    c.rgb = mix(c.rgb, l * vec3(1.12, 0.95, 0.72) + vec3(0.03, 0.015, 0.0), p_sepia / 100.0);
    c.rgb *= 1.0 + (hash(f + 3.0) - 0.5) * p_flicker / 100.0 * 0.5;
    for (int i = 0; i < 4; i++) {
      float s = f + float(i) * 19.0;
      float on = step(1.0 - p_scratches / 100.0 * 0.7, hash(s));
      float x = hash(s + 1.0) + (vnoise(vec2(uv.y * 5.0, s)) - 0.5) * 0.01;
      c.rgb += on * (1.0 - smoothstep(0.0, px(2.0).x, abs(uv.x - x))) * 0.35;
      vec2 d = (uv - hash2(vec2(s, 4.0))) * vec2(ratio(), 1);
      c.rgb -= on * (1.0 - smoothstep(0.004, 0.012, length(d) * (0.7 + vnoise(d * 90.0)))) * 0.5;
    }
    c.rgb *= 1.0 - p_vignette / 100.0 * smoothstep(0.35, 0.85, length(uv - 0.5));
    return c;
  }
  `
})
