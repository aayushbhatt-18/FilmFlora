import { defineFilter } from '../define'

export default defineFilter({
  id: 'terracotta',
  name: 'Terracotta',
  category: 'Warm',
  grade: { temperature: 0.22, tint: 0.14, saturation: 0.05, contrast: 0.12, shadowTint: [0.03, 0, -0.01] }
})
