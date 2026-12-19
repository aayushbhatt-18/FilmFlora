import { num, bool } from '../../propSpec'
import { defineTransition } from '../define'

/** Sweeps around like a clock hand. */
export default defineTransition({
  id: 'clock-wipe',
  name: 'Clock Wipe',
  category: 'Wipe',
  params: { start: num('Start Angle', 0, 360, 0, 1, '°'), softness: num('Softness', 0, 100, 5), counter: bool('Counter-clockwise') },
  easing: 'linear',
  thumbnail: { progress: 0.35 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 c = toC(uv);
    float a = atan(c.x, -c.y) - radians(p_start);
    if (p_counter > 0.5) a = -a;
    a = fract(a / TAU);
    float s = max(0.001, p_softness / 400.0), e = mix(-s, 1.0 + s, p);
    return mix(A(uv), B(uv), 1.0 - smoothstep(e - s, e + s, a));
  }
  `
})
