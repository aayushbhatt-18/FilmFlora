import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Whip-pan rotation with motion blur. */
export default defineTransition({
  id: 'tilt-spin',
  name: 'Tilt Spin',
  category: 'Spin',
  params: { angle: num('Angle', 15, 180, 90, 5, '°'), blur: num('Blur', 0, 100, 50) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 c = toC(uv);
    float t = radians(p_angle), b = p_blur / 100.0 * 0.5 * bell(p);
    vec4 s = vec4(0.0);
    for (int i = 0; i < 16; i++) {
      float o = (float(i) / 15.0 - 0.5) * b;
      s += p < 0.5 ? Am(toUv(rot(t * p + o) * c / (1.0 + p * 0.8))) : Bm(toUv(rot(t * (p - 1.0) + o) * c / (1.0 + (1.0 - p) * 0.8)));
    }
    return s / 16.0;
  }
  `
})
