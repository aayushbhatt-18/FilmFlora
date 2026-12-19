import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Magnifies (or pinches) around a point. */
export default defineEffect({
  id: 'bulge',
  name: 'Bulge',
  category: 'Distortion',
  params: {
    strength: num('Strength', -100, 100, 50),
    radius: num('Radius', 1, 150, 60, 1, '%'),
    centerX: num('Center X', 0, 100, 50, 1, '%'),
    centerY: num('Center Y', 0, 100, 50, 1, '%')
  },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 k = vec2(ratio(), 1.0), c = vec2(p_centerX, p_centerY) / 100.0;
    vec2 d = (uv - c) * k;
    float r = min(1.0, length(d) / (p_radius / 100.0));
    float f = 1.0 - r * r;
    return srcM(c + d * (1.0 - p_strength / 100.0 * 0.7 * f * f) / k);
  }
  `
})
