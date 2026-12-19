import { num, str } from '../../propSpec'
import { defineTransition } from '../define'

/** The new picture slides over the old one, casting a shadow. */
export default defineTransition({
  id: 'slide-over',
  name: 'Slide Over',
  category: 'Slide',
  params: { direction: str('From', 'Right', ['Right', 'Left', 'Bottom', 'Top']), shadow: num('Shadow', 0, 100, 60) },
  easing: 'easeOut',
  thumbnail: { progress: 0.5 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 d = p_direction < 0.5 ? vec2(1, 0) : p_direction < 1.5 ? vec2(-1, 0) : p_direction < 2.5 ? vec2(0, 1) : vec2(0, -1);
    vec2 q = uv - d * (1.0 - p);
    // The old picture drifts away slowly underneath.
    vec4 a = Am(uv + d * p * 0.2);
    float edge = dot(q - 0.5, d) + 0.5;
    a.rgb *= 1.0 - p_shadow / 100.0 * 0.6 * exp(min(edge, 0.0) * 14.0) * smoothstep(0.0, 0.08, p);
    vec4 b = B(q);
    return b + a * (1.0 - b.a) * (1.0 - smoothstep(0.98, 1.0, p));
  }
  `
})
