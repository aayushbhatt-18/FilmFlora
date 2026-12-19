import { defineFilter } from '../define'

export default defineFilter({
  id: 'bleach-bypass',
  name: 'Bleach Bypass',
  category: 'Matte',
  grade: { saturation: -0.55, contrast: 0.4 }
})
