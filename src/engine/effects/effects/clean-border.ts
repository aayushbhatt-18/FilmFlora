import { num, color } from '../../propSpec'
import { defineEffect } from '../define'

/** Plain frame with optional rounded corners. */
export default defineEffect({
  id: 'clean-border',
  name: 'Clean Border',
  category: 'Overlay',
  params: { size: num('Width', 0, 200, 36, 1, 'px'), radius: num('Corner Radius', 0, 400, 40, 1, 'px'), tone: color('Color', '#FFFFFF') },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    vec2 box = vec2(ratio(), 1.0) * 0.5, d = (uv - 0.5) * vec2(ratio(), 1.0);
    float r = min(p_radius / 1080.0, 0.5 - p_size / 1080.0);
    vec2 q = abs(d) - (box - p_size / 1080.0) + r;
    float e = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r, aa = 0.7 / u_res.y;
    return mix(c, vec4(p_tone, 1.0), smoothstep(-aa, aa, e));
  }
  `
})
