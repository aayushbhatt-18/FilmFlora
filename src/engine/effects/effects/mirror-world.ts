import { num, str } from '../../propSpec'
import { defineEffect } from '../define'

/** One half of the picture reflected onto the other. */
export default defineEffect({
  id: 'mirror-world',
  name: 'Mirror World',
  category: 'Distortion',
  params: { axis: str('Mirror', 'Left', ['Left', 'Right', 'Top', 'Bottom', 'Quad']), position: num('Position', 10, 90, 50, 1, '%') },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float m = p_position / 100.0;
    if (p_axis < 0.5) uv.x = m - abs(uv.x - m);
    else if (p_axis < 1.5) uv.x = m + abs(uv.x - m);
    else if (p_axis < 2.5) uv.y = m - abs(uv.y - m);
    else if (p_axis < 3.5) uv.y = m + abs(uv.y - m);
    else uv = m - abs(uv - m);
    return srcM(uv);
  }
  `
})
