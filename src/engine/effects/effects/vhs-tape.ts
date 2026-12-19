import { num } from '../../propSpec'
import { defineEffect } from '../define'

/** Worn video tape: colour bleed, tracking errors, scan lines and noise. */
export default defineEffect({
  id: 'vhs-tape',
  name: 'VHS Tape',
  category: 'Retro',
  popular: true,
  params: {
    bleed: num('Color Bleed', 0, 100, 45),
    tracking: num('Tracking Error', 0, 100, 35),
    noise: num('Noise', 0, 100, 35),
    lines: num('Scan Lines', 0, 100, 30)
  },
  thumbnail: { time: 0.6 },
  css: 'sepia(0.2) saturate(1.3) contrast(1.1)',
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    float f = floor(u_time * 30.0);
    // Slow wobble plus a tracking band that rolls up the picture.
    float wob = (vnoise(vec2(uv.y * 40.0, u_time * 3.0)) - 0.5) * p_tracking / 100.0 * 0.008;
    float roll = fract(uv.y + u_time * 0.12);
    float band = smoothstep(0.9, 0.97, roll) * smoothstep(1.0, 0.97, roll) * p_tracking / 100.0;
    vec2 q = uv + vec2(wob + band * (hash(vec2(floor(uv.y * 240.0), f)) - 0.5) * 0.2, 0);
    vec4 c = src(q);
    // Chroma has far less resolution than luma on tape: average it sideways and shift it right.
    vec3 chroma = vec3(0.0);
    for (int i = 0; i < 9; i++) chroma += src(q - px(p_bleed * 0.5) * vec2(float(i) / 8.0 * 1.6, 0)).rgb;
    chroma /= 9.0;
    c.rgb = luma(c.rgb) + (chroma - luma(chroma)) * 1.15;
    c.rgb = mix(c.rgb, c.rgb * vec3(1.06, 1.0, 0.94) + 0.02, 0.7);
    c.rgb += (hash(vec2(floor(uv.x * 420.0), floor(uv.y * 480.0)) + f) - 0.5) * p_noise / 100.0 * (0.22 + band);
    c.rgb *= 1.0 - p_lines / 100.0 * 0.35 * (0.5 + 0.5 * cos(uv.y * 540.0 * TAU));
    return c;
  }
  `
})
