import { num, color } from '../../propSpec'
import { defineTransition } from '../define'

/** Peels from the bottom-right corner. */
export default defineTransition({
  id: 'corner-curl',
  name: 'Corner Curl',
  category: 'Page Curl',
  params: { radius: num('Roll Size', 2, 30, 12), angle: num('Angle', 10, 80, 40, 1, '°'), back: color('Back of Page', '#F2EEE6') },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 k = vec2(ratio(), 1.0), q = uv * k, dir = vec2(cos(radians(p_angle)), sin(radians(p_angle)));
    float R = p_radius / 100.0, c = mix(dot(k, dir), -R, p), d = dot(q, dir) - c;
    if (d >= R) { vec4 b = B(uv); b.rgb *= 1.0 - 0.45 * exp(-(d - R) / R * 1.5) * smoothstep(0.0, 0.05, p) * (1.0 - smoothstep(0.9, 1.0, p)); return b; }
    float a = asin(clamp(d / R, 0.0, 1.0));
    // Move along the peel direction to the point of the flat page that ended up here.
    float over = d > 0.0 ? R * (PI - a) - d : R * PI - 2.0 * d;
    vec2 s = (q + dir * over) / k;
    if (p > 0.0 && inside(s) > 0.5) {
      vec4 b = A(s);
      float shade = d > 0.0 ? 0.65 + 0.35 * cos(a) : 1.0;
      return vec4(mix(b.rgb, p_back * b.a, 0.82) * shade, b.a);
    }
    if (d <= 0.0) return A(uv);
    s = (q + dir * (R * a - d)) / k;
    if (inside(s) > 0.5) { vec4 f = A(s); return vec4(f.rgb * (0.6 + 0.4 * cos(a)), f.a); }
    return B(uv);
  }
  `
})
