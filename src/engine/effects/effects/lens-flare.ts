import { num, color } from '../../propSpec'
import { defineEffect } from '../define'

/** Sun star, halo and ghosts on the line through the centre. */
export default defineEffect({
  id: 'lens-flare',
  name: 'Lens Flare',
  category: 'Lens',
  params: {
    posX: num('Position X', -20, 120, 25, 1, '%'),
    posY: num('Position Y', -20, 120, 22, 1, '%'),
    intensity: num('Intensity', 0, 100, 70),
    tone: color('Color', '#FFE2B0')
  },
  thumbnail: { time: 0 },
  css: 'brightness(1.12)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    vec2 k = vec2(ratio(), 1.0), s = (vec2(p_posX, p_posY) / 100.0 - 0.5) * k, d = (uv - 0.5) * k;
    vec2 q = d - s;
    float r = length(q), a = atan(q.y, q.x);
    vec3 l = p_tone * (0.84 / (1.0 + r * r * 260.0) + exp(-r * 7.0) * 0.5);
    l += p_tone * pow(abs(cos(a * 3.0 + 0.4)), 60.0) * exp(-r * 5.0) * 0.7;
    l += vec3(0.4, 0.6, 1.0) * exp(-abs(q.y) * 160.0) * exp(-abs(q.x) * 2.2) * 0.45;
    l += vec3(1.0, 0.6, 0.4) * (1.0 - smoothstep(0.0, 0.03, abs(r - 0.32))) * 0.12;
    for (int i = 0; i < 5; i++) {
      float n = float(i), rad = 0.03 + 0.05 * hash(n + 2.0);
      vec2 g = d + s * (0.35 + n * 0.33);
      l += hsv2rgb(vec3(0.08 + 0.13 * n, 0.45, 1.0)) * (1.0 - smoothstep(rad * 0.85, rad, length(g))) * 0.12;
    }
    return vec4(1.0 - (1.0 - c.rgb) * (1.0 - clamp(l * p_intensity / 100.0, 0.0, 1.0)), c.a);
  }
  `
})
