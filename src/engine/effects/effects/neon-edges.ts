import { num, bool, color } from '../../propSpec'
import { defineEffect } from '../define'

/** Glowing outlines on a darkened picture. */
export default defineEffect({
  id: 'neon-edges',
  name: 'Neon Edges',
  category: 'Stylize',
  params: { glow: num('Glow', 0, 200, 110, 1, '%'), darken: num('Darken', 0, 100, 80), tone: color('Color', '#19E3D2'), rainbow: bool('Rainbow') },
  thumbnail: { time: 0.5 },
  css: 'contrast(1.6) brightness(0.8)',
  glsl: /* glsl */ `
  float edge(vec2 uv, float w) {
    vec2 e = px(w);
    float l = luma(src(uv - vec2(e.x, 0)).rgb), r = luma(src(uv + vec2(e.x, 0)).rgb), t = luma(src(uv - vec2(0, e.y)).rgb), b = luma(src(uv + vec2(0, e.y)).rgb);
    return length(vec2(r - l, b - t));
  }
  vec4 effect(vec2 uv) {
    vec4 c = src(uv);
    float g = smoothstep(0.05, 0.3, edge(uv, 1.5)) + 0.5 * smoothstep(0.05, 0.5, edge(uv, 5.0)) + 0.3 * smoothstep(0.1, 0.6, edge(uv, 11.0));
    vec3 tone = p_rainbow > 0.5 ? hsv2rgb(vec3(uv.x * 0.6 + uv.y * 0.4 + u_time * 0.15, 0.8, 1.0)) : p_tone;
    return vec4(c.rgb * (1.0 - p_darken / 100.0) + tone * g * p_glow / 100.0 * c.a, c.a);
  }
  `
})
