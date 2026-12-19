import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** Rainbow flare sweeping across. */
export default defineTransition({
  id: 'prism-leak',
  name: 'Prism Leak',
  category: 'Light Leak',
  params: { strength: num('Strength', 0, 100, 75), angle: num('Angle', -90, 90, 25, 1, '°') },
  easing: 'linear',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 c = rot(-radians(p_angle)) * toC(uv);
    float x = c.x / ratio() + 0.5 - mix(-0.6, 1.6, p) + (fbm(uv * 3.0) - 0.5) * 0.25;
    float k = exp(-x * x * 9.0) * bell(p) * p_strength / 100.0;
    vec4 a = mix(A(uv), B(uv), smoothstep(0.35, 0.65, p));
    a.rgb += (hsv2rgb(vec3(fract(x * 0.9 + 0.5), 0.65, 1.0)) * k + vec3(k * k * 0.8)) * a.a;
    return a;
  }
  `
})
