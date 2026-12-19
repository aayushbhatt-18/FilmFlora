import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Wide-angle barrel (or, when negative, pincushion) distortion. */
export default defineEffect({
  id: 'fisheye',
  name: 'Fisheye',
  category: 'Lens',
  params: { strength: num('Strength', -100, 100, 55), zoom: num('Zoom', 50, 200, 100, 1, '%') },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 k = vec2(ratio(), 1.0), d = (uv - 0.5) * k / (p_zoom / 100.0);
    float s = p_strength / 100.0, r2 = dot(d, d), corner = dot(k, k) * 0.25;
    // Corners stay put for positive strengths so no edges show.
    float f = s >= 0.0 ? (1.0 + s * r2 * 1.4) / (1.0 + s * corner * 1.4) : 1.0 / (1.0 - s * r2);
    return srcM(0.5 + d * f / k);
  }
  `
})
