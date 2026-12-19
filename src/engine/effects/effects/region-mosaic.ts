import { num, str } from '../../propSpec'
import { defineEffect } from '../define'

/** Hides a face, plate or screen: pixelates or blurs one region. Keyframe the position to follow it. */
export default defineEffect({
  id: 'region-mosaic',
  name: 'Region Mosaic',
  category: 'Privacy',
  popular: true,
  params: {
    posX: num('Position X', 0, 100, 50, 0.5, '%'),
    posY: num('Position Y', 0, 100, 40, 0.5, '%'),
    width: num('Width', 1, 100, 24, 0.5, '%'),
    height: num('Height', 1, 100, 36, 0.5, '%'),
    size: num('Mosaic Size', 4, 120, 30, 1, 'px'),
    shape: str('Shape', 'Ellipse', ['Ellipse', 'Rectangle']),
    style: str('Style', 'Pixels', ['Pixels', 'Blur'])
  },
  thumbnail: { time: 0 },
  glsl: /* glsl */ `
  vec4 effect(vec2 uv) {
    vec2 d = (uv - vec2(p_posX, p_posY) / 100.0) / (vec2(p_width, p_height) / 200.0);
    float e = p_shape < 0.5 ? length(d) : max(abs(d.x), abs(d.y));
    vec4 hidden = vec4(0.0);
    if (p_style < 0.5) {
      vec2 s = px(p_size), id = floor(uv / s);
      for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) hidden += src((id + (vec2(x, y) + 0.5) / 4.0) * s) / 16.0;
    } else {
      // Golden-angle spiral of samples: a wide, smooth blur in one pass.
      for (int i = 0; i < 64; i++) {
        float a = float(i) * 2.39996;
        hidden += src(uv + vec2(cos(a), sin(a)) * px(p_size * 2.0) * sqrt((float(i) + 0.5) / 64.0)) / 64.0;
      }
    }
    return e > 1.0 ? src(uv) : hidden;
  }
  `
})
