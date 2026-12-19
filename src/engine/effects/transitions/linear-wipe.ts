import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** A straight edge uncovers the new picture. */
export default defineTransition({
  id: 'linear-wipe',
  name: 'Linear Wipe',
  category: 'Wipe',
  params: { angle: num('Angle', -180, 180, 0, 1, '°'), softness: num('Softness', 0, 100, 10) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.5 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 d = vec2(cos(radians(p_angle)), sin(radians(p_angle)));
    float reach = (abs(d.x) * ratio() + abs(d.y)) * 0.5, s = max(0.002, p_softness / 100.0 * reach);
    float edge = mix(-reach - s, reach + s, p);
    return mix(A(uv), B(uv), 1.0 - smoothstep(edge - s, edge + s, dot(toC(uv), d)));
  }
  `
})
