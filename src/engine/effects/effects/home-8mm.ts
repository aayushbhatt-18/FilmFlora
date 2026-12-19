import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Small-gauge home movie: warm colour, gate weave and a rounded frame. */
export default defineEffect({
  id: 'home-8mm',
  name: '8mm Home',
  category: 'Retro',
  params: { warmth: num('Warmth', 0, 100, 55), weave: num('Gate Weave', 0, 100, 40), grain: num('Grain', 0, 100, 45), gate: num('Frame Edge', 0, 100, 50) },
  thumbnail: { time: 0.5 },
  css: 'sepia(0.4) saturate(1.2) brightness(1.04)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float f = floor(u_time * 18.0);
    vec2 w = (vec2(vnoise(vec2(f * 0.7, 1.0)), vnoise(vec2(f * 0.7, 8.0))) - 0.5) * p_weave / 100.0 * 0.02;
    vec4 c = srcM(uv + w);
    float k = p_warmth / 100.0;
    c.rgb = mix(c.rgb, pow(max(c.rgb, 0.0), vec3(0.88, 0.97, 1.2)) * vec3(1.08, 1.0, 0.86) + vec3(0.04, 0.02, 0.0), k);
    c.rgb += (vnoise(uv / px(3.0) + hash(f) * 97.0) - 0.5) * p_grain / 100.0 * 0.3;
    vec2 q = abs(uv - 0.5 + w * 0.5) - 0.5 + 0.06;
    float r = length(max(q, 0.0) * vec2(ratio(), 1));
    c.rgb *= mix(1.0, 1.0 - smoothstep(0.05, 0.065, r), p_gate / 100.0);
    return c;
  }
  `
})
