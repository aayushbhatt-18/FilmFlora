import { num, bool } from '../../propSpec'
import { defineTransition } from '../define'

/** Slats turn open like a blind. */
export default defineTransition({
  id: 'venetian',
  name: 'Venetian',
  category: 'Wipe',
  params: { slats: num('Slats', 2, 40, 10), vertical: bool('Vertical'), stagger: num('Stagger', 0, 100, 35) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.5 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float x = p_vertical > 0.5 ? uv.x : uv.y, id = floor(x * p_slats) / p_slats, g = p_stagger / 100.0;
    float q = clamp(p * (1.0 + g) - id * g, 0.0, 1.0);
    return fract(x * p_slats) < q ? B(uv) : A(uv);
  }
  `
})
