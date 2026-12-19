import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Out to black, then in. */
export default defineTransition({
  id: 'fade-to-black',
  name: 'Fade to Black',
  category: 'Basic',
  params: { hold: num('Hold', 0, 80, 10, 1, '%') },
  easing: 'linear',
  thumbnail: { progress: 0.3 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float h = p_hold / 200.0, a = smoothstep(0.0, 0.5 - h, p), b = smoothstep(0.5 + h, 1.0, p);
    return p < 0.5 ? mix(A(uv), fill(vec3(0), uv), a) : mix(fill(vec3(0), uv), B(uv), b);
  }
  `
})
