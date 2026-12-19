import { defineFilter } from '../define'

export default defineFilter({
  id: 'desert-epic',
  name: 'Desert Epic',
  category: 'Cinematic',
  grade: { temperature: 0.28, contrast: 0.24, saturation: -0.12, midTint: [0.03, 0.015, -0.03] }
})
