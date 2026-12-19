import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Both pictures twist into a vortex. */
export default defineTransition({
  id: 'whirl',
  name: 'Whirl',
  category: 'Spin',
  params: { twist: num('Twist', 45, 1080, 360, 15, '°') },
  easing: 'easeInOut',
  thumbnail: { progress: 0.35 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 c = toC(uv);
    float a = radians(p_twist) * bell(p) * exp(-length(c) * 2.2);
    vec2 q = toUv(rot(a) * c);
    return mix(Am(q), Bm(q), smoothstep(0.3, 0.7, p));
  }
  `
})
