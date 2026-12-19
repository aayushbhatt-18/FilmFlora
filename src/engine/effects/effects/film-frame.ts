import { num, color } from '../../propSpec'
import { defineEffect } from '../define'

/** Film strip borders with sprocket holes. */
export default defineEffect({
  id: 'film-frame',
  name: 'Film Frame',
  category: 'Overlay',
  params: { size: num('Border', 2, 25, 9, 0.5, '%'), holes: num('Holes', 4, 30, 12), tone: color('Color', '#101010') },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float b = p_size / 100.0, y = min(uv.y, 1.0 - uv.y);
    if (y > b) return c;
    // Rounded rectangular holes centred in the strip.
    vec2 cell = vec2(fract(uv.x * p_holes) - 0.5, y / b - 0.5), size = vec2(ratio() / p_holes, b);
    vec2 q = abs(cell * size) - vec2(0.28, 0.24) * size + 0.006;
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - 0.006, aa = 1.0 / u_res.y;
    return vec4(mix(vec3(0.93), p_tone, smoothstep(-aa, aa, d)), 1.0) * c.a;
  }
  `
})
