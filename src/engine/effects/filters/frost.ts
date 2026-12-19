import { defineFilter } from '../define'

export default defineFilter({
  id: 'frost',
  name: 'Frost',
  category: 'Cool',
  grade: { temperature: -0.22, saturation: -0.35, gamma: 0.88, highTint: [-0.01, 0.005, 0.02] }
})
