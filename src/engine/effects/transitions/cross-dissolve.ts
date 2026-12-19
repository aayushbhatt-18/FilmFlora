import { defineTransition } from '../define'

/** One picture fades into the other. */
export default defineTransition({
  id: 'cross-dissolve',
  name: 'Cross Dissolve',
  category: 'Basic',
  popular: true,
  params: {},
  easing: 'linear',
  thumbnail: { progress: 0.5 },
  glsl: /* glsl */ `
  vec4 transition(vec2 uv, float p) { return mix(A(uv), B(uv), p); }
  `
})
