import { defineFilter } from '../define'

export default defineFilter({
  id: 'cross-lab',
  name: 'Cross Lab',
  category: 'Vintage',
  grade: { contrast: 0.3, saturation: 0.2, shadowTint: [-0.03, 0, 0.07], highTint: [0.04, 0.06, -0.06] }
})
