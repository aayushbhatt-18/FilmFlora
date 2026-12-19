import { num, str } from '../../propSpec'
import { defineEffect } from '../define'

/** Bright pixels drip along a line, approximating sorted pixel runs. */
export default defineEffect({
  id: 'pixel-sorter',
  name: 'Pixel Sorter',
  category: 'Glitch',
  params: {
    threshold: num('Threshold', 0, 100, 45),
    length: num('Streak Length', 0, 100, 40),
    direction: str('Direction', 'Down', ['Down', 'Up', 'Left', 'Right'])
  },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 dir = p_direction < 0.5 ? vec2(0, -1) : p_direction < 1.5 ? vec2(0, 1) : p_direction < 2.5 ? vec2(1, 0) : vec2(-1, 0);
    float lane = dir.x == 0.0 ? floor(uv.x / px(3.0).x) : floor(uv.y / px(3.0).y);
    float len = p_length / 100.0 * 0.5 * (0.35 + 0.65 * hash(lane));
    vec4 best = src(uv);
    float own = luma(best.rgb), top = own;
    for (int i = 1; i <= 32; i++) {
      float f = float(i) / 32.0;
      vec4 c = src(uv + dir * len * f);
      float l = luma(c.rgb) * (1.0 - 0.5 * f);
      if (luma(c.rgb) > p_threshold / 100.0 && l > top) { top = l; best = c; }
    }
    return best;
  }
  `
})
