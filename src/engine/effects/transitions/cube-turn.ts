import { num } from '../../propSpec'
import { defineTransition } from '../define'

/** The two pictures are neighbouring faces of a turning cube. */
export default defineTransition({
  id: 'cube-turn',
  name: 'Cube Turn',
  category: '3D',
  popular: true,
  params: { shade: num('Shading', 0, 100, 50), perspective: num('Perspective', 10, 100, 50) },
  easing: 'easeInOut',
  thumbnail: { progress: 0.4 },
  glsl: /* glsl */ `
  // One cube face turned by \`f\` radians; w of the result is 0 when the ray misses it.
  vec3 face(vec2 s, float f, float cam) {
    float r = ratio() * 0.5;
    vec3 c = vec3(-sin(f) * r, 0.0, r - cos(f) * r), u = vec3(cos(f), 0.0, -sin(f));
    vec3 h = planeHit(s, c, u, cam);
    // Only faces that look at the camera.
    float facing = dot(vec3(-sin(f), 0.0, -cos(f)), vec3(s, cam));
    return vec3(h.xy, h.z > 0.0 && facing < 0.0 && abs(h.x) <= r + 1e-4 && abs(h.y) <= 0.5 + 1e-4 ? 1.0 : 0.0);
  }
  vec4 transition(vec2 uv, float p) {
    vec2 s = toC(uv);
    float cam = mix(6.0, 1.4, p_perspective / 100.0), a = p * PI * 0.5, dark = p_shade / 100.0;
    // Step back a little mid-turn so the cube's edge doesn't poke through the camera.
    s *= 1.0 + 0.25 * bell(p);
    vec3 h = face(s, a, cam);
    if (h.z > 0.5) { vec4 c = A(clamp(toUv(h.xy), 0.0, 1.0)); return vec4(c.rgb * (1.0 - dark * sin(a)), c.a); }
    h = face(s, a - PI * 0.5, cam);
    if (h.z > 0.5) { vec4 c = B(clamp(toUv(h.xy), 0.0, 1.0)); return vec4(c.rgb * (1.0 - dark * cos(a)), c.a); }
    return fill(vec3(0), uv) * bell(p);
  }
  `
})
