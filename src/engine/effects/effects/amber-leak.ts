import { num, color } from '../../propSpec'
import { defineEffect } from '../define'

/** Warm light spilling over the film from the side. */
export default defineEffect({
  id: 'amber-leak',
  name: 'Amber Leak',
  category: 'Light Leaks',
  popular: true,
  params: { intensity: num('Intensity', 0, 100, 60), speed: num('Speed', 0, 100, 35), tone: color('Color', '#FF9A3C') },
  thumbnail: { time: 1 },
  css: 'sepia(0.3) brightness(1.15) saturate(1.3)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float t = u_time * p_speed / 50.0;
    float leak = 1.0 - smoothstep(0.0, 0.75, uv.x + (fbm(vec2(uv.y * 1.6, t * 0.6)) - 0.5) * 0.8 + 0.15 * sin(t));
    leak += 0.6 * (1.0 - smoothstep(0.0, 0.35, distance(uv, vec2(0.9 + 0.1 * sin(t * 0.7), 0.15 + 0.2 * cos(t * 0.5)))));
    vec3 l = mix(p_tone, vec3(1.0, 0.25, 0.1), smoothstep(0.2, 0.9, fbm(uv * 2.0 + t))) * leak * p_intensity / 100.0;
    return vec4(1.0 - (1.0 - c.rgb) * (1.0 - clamp(l, 0.0, 1.0)), c.a);
  }
  `
})
