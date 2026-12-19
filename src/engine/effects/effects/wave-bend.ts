import { num, bool } from '../../propSpec'
import { defineEffect } from '../define'

/** Rolling sine waves. */
export default defineEffect({
  id: 'wave-bend',
  name: 'Wave Bend',
  category: 'Distortion',
  popular: true,
  params: { amplitude: num('Amplitude', 0, 200, 40, 1, 'px'), frequency: num('Frequency', 1, 30, 5, 0.5), speed: num('Speed', 0, 100, 40), vertical: bool('Vertical') },
  thumbnail: { time: 0.5 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float ph = u_time * p_speed / 8.0;
    vec2 d = p_vertical > 0.5 ? vec2(0, sin(uv.x * p_frequency * PI + ph)) : vec2(sin(uv.y * p_frequency * PI + ph), 0);
    return srcM(uv + d * px(p_amplitude));
  }
  `
})
