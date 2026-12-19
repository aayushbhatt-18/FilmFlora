import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Sharp band with a progressive blur above and below, like a miniature set. */
export default defineEffect({
  id: 'tilt-shift-mini',
  name: 'Tilt Shift Mini',
  category: 'Blur',
  params: {
    focus: num('Focus Position', 0, 100, 55, 1, '%'),
    width: num('Focus Width', 0, 100, 22, 1, '%'),
    blur: num('Blur', 0, 60, 18, 1, 'px'),
    angle: num('Angle', -90, 90, 0, 1, '°'),
    pop: num('Color Pop', 0, 100, 30)
  },
  passes: 2,
  thumbnail: { time: 0 },
  css: 'saturate(1.3)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 d = rot(-radians(p_angle)) * ((uv - vec2(0.5, p_focus / 100.0)) * vec2(ratio(), 1.0));
    float s = p_blur * smoothstep(p_width / 200.0, p_width / 200.0 + 0.35, abs(d.y));
    vec4 c = gauss(uv, u_pass == 0 ? vec2(1, 0) : vec2(0, 1), s);
    if (u_pass == 1) c.rgb = mix(vec3(luma(c.rgb)), c.rgb, 1.0 + p_pop / 100.0);
    return c;
  }
  `
})
