import { num, color } from '../../propSpec'
import { defineTransition } from '../define'

/** The old picture rolls off like a page, from right to left. */
export default defineTransition({
  id: 'page-peel',
  name: 'Page Peel',
  category: 'Page Curl',
  popular: true,
  params: { radius: num('Roll Size', 2, 30, 10), back: color('Back of Page', '#F2EEE6') },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    float R = p_radius / 100.0, c = mix(1.0, -R, p), d = uv.x - c;
    // Right of the roll: the new picture in the roll's shadow.
    if (d >= R) { vec4 b = B(uv); b.rgb *= 1.0 - 0.45 * exp(-(d - R) / R * 1.5) * smoothstep(0.0, 0.05, p) * (1.0 - smoothstep(0.9, 1.0, p)); return b; }
    // Where on the flat page the visible surfaces come from: the roll's back first, then its front.
    float a = asin(clamp(d / R, 0.0, 1.0));
    float over = d > 0.0 ? c + R * (PI - a) : c + R * PI - d;
    if (p > 0.0 && over <= 1.0) {
      vec4 s = A(vec2(over, uv.y));
      float shade = d > 0.0 ? 0.65 + 0.35 * cos(a) : 1.0;
      return vec4(mix(s.rgb, p_back * s.a, 0.82) * shade, s.a);
    }
    if (d <= 0.0) return A(uv);
    float front = c + R * a;
    if (front <= 1.0) { vec4 s = A(vec2(front, uv.y)); return vec4(s.rgb * (0.6 + 0.4 * cos(a)), s.a); }
    return B(uv);
  }
  `
})
