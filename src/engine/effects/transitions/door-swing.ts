import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** The old picture splits and swings open like double doors. */
export default defineTransition({
  id: 'door-swing',
  name: 'Door Swing',
  category: '3D',
  params: { depth: num('Push Through', 0, 100, 40) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.45 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) {
    vec2 s = toC(uv);
    float r = ratio() * 0.5, cam = 1.8, side = s.x < 0.0 ? -1.0 : 1.0;
    // Fully open means edge-on to the camera.
    float a = p * (PI * 0.5 + atan(r / cam));
    vec3 u = vec3(-side * cos(a), 0.0, sin(a));
    vec3 h = planeHit(s, vec3(side * r, 0, 0), u, cam);
    float z = 1.0 + p_depth / 100.0 * 0.6 * (1.0 - p);
    vec4 b = B(0.5 + (uv - 0.5) / z);
    b.rgb *= mix(0.35, 1.0, p);
    if (p < 1.0 && h.z > 0.0 && h.x >= -1e-4 && h.x <= r + 1e-4 && abs(h.y) <= 0.5 + 1e-4) {
      vec4 c = A(clamp(toUv(vec2(side * (r - h.x), h.y)), 0.0, 1.0));
      c.rgb *= 1.0 - 0.6 * sin(min(a, PI * 0.5));
      return c + b * (1.0 - c.a);
    }
    return b;
  }
  `
})
