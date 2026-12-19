import { defineFilter } from '../define'

export default defineFilter({
  id: 'neon-nights',
  name: 'Neon Nights',
  category: 'Vivid',
  grade: { saturation: 0.6, contrast: 0.28, shadowTint: [0.04, -0.02, 0.07], highTint: [0.01, 0.02, 0.02] }
})
