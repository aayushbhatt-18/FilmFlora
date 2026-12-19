import { defineFilter } from '../define'

export default defineFilter({
  id: 'blockbuster',
  name: 'Blockbuster',
  category: 'Cinematic',
  grade: { contrast: 0.32, saturation: 0.08, shadowTint: [-0.015, 0, 0.025], highTint: [0.03, 0.01, -0.02] }
})
