import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Dreamy diffusion: a blurred copy screened over the picture. */
export default defineEffect({
  id: 'soft-glow',
  name: 'Soft Glow',
  category: 'Light',
  popular: true,
  params: { amount: num('Amount', 0, 100, 45), radius: num('Radius', 0, 100, 24, 1, 'px') },
  passes: 3,
  thumbnail: { time: 0 },
  css: 'brightness(1.08) contrast(0.95)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    if (u_pass < 2) return gauss(uv, u_pass == 0 ? vec2(1, 0) : vec2(0, 1), p_radius);
    vec4 c = orig(uv), g = src(uv);
    vec3 screen = c.rgb + g.rgb - c.rgb * g.rgb;
    return vec4(mix(c.rgb, screen, p_amount / 100.0), c.a);
  }
  `
})
