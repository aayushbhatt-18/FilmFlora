import { num, color } from '../../propSpec'
import { defineEffect } from '../define'

/** Soft pink glow drifting across the picture. */
export default defineEffect({
  id: 'rose-flare',
  name: 'Rose Flare',
  category: 'Light Leaks',
  params: { intensity: num('Intensity', 0, 100, 55), speed: num('Speed', 0, 100, 30), tone: color('Color', '#FF5C8A') },
  thumbnail: { time: 2 },
  css: 'brightness(1.1) saturate(1.1)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float t = u_time * p_speed / 40.0;
    vec2 k = vec2(ratio(), 1.0);
    vec3 l = vec3(0.0);
    for (int i = 0; i < 3; i++) {
      float n = float(i);
      vec2 o = vec2(0.5 + 0.5 * sin(t * (0.5 + n * 0.17) + n * 2.1), 0.4 + 0.4 * cos(t * (0.4 + n * 0.11) + n));
      l += mix(p_tone, vec3(1.0, 0.75, 0.5), n / 3.0) * exp(-dot((uv - o) * k, (uv - o) * k) * (5.0 + n * 3.0));
    }
    return vec4(1.0 - (1.0 - c.rgb) * (1.0 - clamp(l * p_intensity / 100.0, 0.0, 1.0)), c.a);
  }
  `
})
