import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Bevelled tiles with grout. */
export default defineEffect({
  id: 'mosaic',
  name: 'Mosaic',
  category: 'Stylize',
  params: { size: num('Tile Size', 6, 200, 34, 1, 'px'), bevel: num('Bevel', 0, 100, 50) },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 s = px(p_size), id = floor(uv / s), f = fract(uv / s);
    vec4 c = src((id + 0.5) * s);
    float light = smoothstep(0.0, 0.16, min(1.0 - f.x, 1.0 - f.y)) - smoothstep(0.0, 0.16, min(f.x, f.y));
    c.rgb += light * 0.22 * p_bevel / 100.0 * c.a;
    return c;
  }
  `
})
