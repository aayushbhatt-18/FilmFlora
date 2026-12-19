import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** A shock wave ripples outward and changes the picture behind it. */
export default defineTransition({
  id: 'ripple-melt',
  name: 'Ripple Melt',
  category: 'Warp',
  params: { amplitude: num('Amplitude', 0, 100, 45), rings: num('Rings', 1, 20, 7) },
  easing: 'linear',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 c = toC(uv);
    float r = length(c), far = length(vec2(ratio(), 1.0)) * 0.5, front = mix(-0.25, far + 0.25, p);
    float w = sin((r - front) * p_rings * TAU) * exp(-abs(r - front) * 5.0) * bell(p) * p_amplitude / 100.0 * 0.12;
    vec2 q = uv + c / max(r, 1e-4) / vec2(ratio(), 1.0) * w;
    vec4 o = mix(Am(q), Bm(q), 1.0 - smoothstep(front - 0.12, front + 0.12, r));
    o.rgb *= 1.0 + w * 3.0;
    return o;
  }
  `
})
