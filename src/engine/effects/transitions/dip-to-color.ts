import { num, color } from '../../propSpec'
import { defineTransition } from '../define'

/** Out to any colour, then in. */
export default defineTransition({
  id: 'dip-to-color',
  name: 'Dip to Color',
  category: 'Basic',
  params: { tone: color('Color', '#00B8A9'), hold: num('Hold', 0, 80, 10, 1, '%') },
  easing: 'linear',
  thumbnail: { progress: 0.35 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float h = p_hold / 200.0, a = smoothstep(0.0, 0.5 - h, p), b = smoothstep(0.5 + h, 1.0, p);
    return p < 0.5 ? mix(A(uv), fill(p_tone, uv), a) : mix(fill(p_tone, uv), B(uv), b);
  }
  `
})
