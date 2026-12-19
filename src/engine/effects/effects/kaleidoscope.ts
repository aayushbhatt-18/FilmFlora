import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Mirrored wedges around the centre. */
export default defineEffect({
  id: 'kaleidoscope',
  name: 'Kaleidoscope',
  category: 'Distortion',
  params: { segments: num('Segments', 2, 24, 8), spin: num('Spin', -100, 100, 15), zoom: num('Zoom', 20, 300, 100, 1, '%') },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 k = vec2(ratio(), 1.0), d = (uv - 0.5) * k;
    float w = TAU / p_segments, a = atan(d.y, d.x) + u_time * p_spin / 100.0;
    a = abs(mod(a, w) - w * 0.5);
    return srcM(0.5 + vec2(cos(a), sin(a)) * length(d) / (p_zoom / 100.0) / k);
  }
  `
})
