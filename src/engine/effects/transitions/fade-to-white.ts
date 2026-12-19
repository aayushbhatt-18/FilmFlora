import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Out to white, then in. */
export default defineTransition({
  id: 'fade-to-white',
  name: 'Fade to White',
  category: 'Basic',
  params: { hold: num('Hold', 0, 80, 5, 1, '%') },
  easing: 'linear',
  thumbnail: { progress: 0.35 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float h = p_hold / 200.0, a = smoothstep(0.0, 0.5 - h, p), b = smoothstep(0.5 + h, 1.0, p);
    return p < 0.5 ? mix(A(uv), fill(vec3(1), uv), a) : mix(fill(vec3(1), uv), B(uv), b);
  }
  `
})
