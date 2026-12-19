import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Rays from a bright point; bright parts of the picture feed the rays. */
export default defineEffect({
  id: 'sunburst',
  name: 'Sunburst',
  category: 'Light Leaks',
  params: {
    intensity: num('Intensity', 0, 100, 55),
    posX: num('Position X', -20, 120, 75, 1, '%'),
    posY: num('Position Y', -20, 120, 10, 1, '%'),
    length: num('Ray Length', 0, 100, 60)
  },
  thumbnail: { time: 0 },
  css: 'brightness(1.2)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 c0 = vec2(p_posX, p_posY) / 100.0;
    vec4 c = src(uv);
    vec3 rays = vec3(0.0);
    float jitter = hash(uv * u_res), w = 1.0;
    for (int i = 0; i < 32; i++) {
      vec3 s = src(mix(uv, c0, (float(i) + jitter) / 32.0 * p_length / 100.0)).rgb;
      rays += s * smoothstep(0.55, 0.95, luma(s)) * w;
      w *= 0.955;
    }
    vec2 d = (uv - c0) * vec2(ratio(), 1.0);
    float a = atan(d.y, d.x);
    float beam = 0.55 + 0.45 * vnoise(vec2(a * 9.0, u_time * 0.4));
    vec3 sun = vec3(1.0, 0.88, 0.62) * beam * exp(-length(d) * mix(6.0, 1.6, p_length / 100.0));
    vec3 l = (rays / 14.0 + sun) * p_intensity / 100.0;
    return vec4(1.0 - (1.0 - c.rgb) * (1.0 - clamp(l, 0.0, 1.0)), c.a);
  }
  `
})
