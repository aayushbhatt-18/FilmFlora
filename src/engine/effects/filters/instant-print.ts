import { defineFilter } from '../define'

export default defineFilter({
  id: 'instant-print',
  name: 'Instant Print',
  category: 'Vintage',
  grade: { fade: 0.1, temperature: 0.14, contrast: 0.08, exposure: 0.1, shadowTint: [0.02, 0, 0.03], highTint: [0.03, 0.025, -0.03] }
})
