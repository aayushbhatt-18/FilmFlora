import { defineFilter } from '../define'

export default defineFilter({
  id: 'golden-hour',
  name: 'Golden Hour',
  category: 'Cinematic',
  grade: { temperature: 0.35, saturation: 0.18, exposure: 0.12, highTint: [0.04, 0.02, -0.03] }
})
