import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Large flat pixels. */
export default defineEffect({
  id: 'pixelate',
  name: 'Pixelate',
  category: 'Stylize',
  params: { size: num('Pixel Size', 2, 200, 24, 1, 'px') },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 s = px(p_size), id = floor(uv / s);
    vec4 c = vec4(0.0);
    for (int y = 0; y < 3; y++) for (int x = 0; x < 3; x++) c += src((id + (vec2(x, y) + 0.5) / 3.0) * s);
    return c / 9.0;
  }
  `
})
