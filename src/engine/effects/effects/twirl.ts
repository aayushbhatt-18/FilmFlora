import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Spiral distortion around a point. */
export default defineEffect({
  id: 'twirl',
  name: 'Twirl',
  category: 'Distortion',
  params: {
    angle: num('Angle', -720, 720, 160, 1, '°'),
    radius: num('Radius', 1, 150, 70, 1, '%'),
    centerX: num('Center X', 0, 100, 50, 1, '%'),
    centerY: num('Center Y', 0, 100, 50, 1, '%')
  },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 k = vec2(ratio(), 1.0), c = vec2(p_centerX, p_centerY) / 100.0;
    vec2 d = (uv - c) * k;
    float f = max(0.0, 1.0 - length(d) / (p_radius / 100.0));
    return srcM(c + rot(radians(p_angle) * f * f) * d / k);
  }
  `
})
