import { num, bool } from '../../propSpec'
import { defineTransition } from '../define'

/** Opens from the middle. */
export default defineTransition({
  id: 'barn-doors',
  name: 'Barn Doors',
  category: 'Wipe',
  params: { vertical: bool('Vertical'), softness: num('Softness', 0, 100, 4) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.5 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float d = abs((p_vertical > 0.5 ? uv.y : uv.x) - 0.5) * 2.0, s = max(0.002, p_softness / 100.0), e = mix(-s, 1.0 + s, p);
    return mix(A(uv), B(uv), 1.0 - smoothstep(e - s, e + s, d));
  }
  `
})
