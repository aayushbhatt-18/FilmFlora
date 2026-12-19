import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Even Gaussian blur: one horizontal and one vertical pass. */
export default defineEffect({
  id: 'gaussian-haze',
  name: 'Gaussian Haze',
  category: 'Blur',
  popular: true,
  params: { radius: num('Radius', 0, 100, 16, 1, 'px') },
  passes: 2,
  thumbnail: { time: 0 },
  css: 'blur(4px)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) { return gauss(uv, u_pass == 0 ? vec2(1, 0) : vec2(0, 1), p_radius); }
  `
})
