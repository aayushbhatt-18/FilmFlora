import { num, color } from '../../propSpec'
import { defineEffect } from '../define'

/** Shadows in one colour, highlights in another. */
export default defineEffect({
  id: 'duotone',
  name: 'Duotone',
  category: 'Stylize',
  params: { dark: color('Shadows', '#1B1464'), light: color('Highlights', '#FFD54A'), contrast: num('Contrast', 0, 100, 30), amount: num('Amount', 0, 100, 100, 1, '%') },
  thumbnail: { time: 0 },
  css: 'grayscale(1) sepia(0.6) hue-rotate(190deg)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float l = c.a > 0.0 ? luma(c.rgb / c.a) : 0.0;
    l = mix(l, smoothstep(0.1, 0.9, l), p_contrast / 100.0);
    return vec4(mix(c.rgb, mix(p_dark, p_light, l) * c.a, p_amount / 100.0), c.a);
  }
  `
})
