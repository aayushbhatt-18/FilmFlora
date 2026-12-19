import { defineFilter } from '../define'

export default defineFilter({
  id: 'blue-hour',
  name: 'Blue Hour',
  category: 'Cool',
  grade: { temperature: -0.3, contrast: 0.1, exposure: -0.12, shadowTint: [0, 0.005, 0.05] }
})
