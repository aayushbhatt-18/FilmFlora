import { defineFilter } from '../define'

export default defineFilter({
  id: 'sunkissed',
  name: 'Sunkissed',
  category: 'Warm',
  grade: { temperature: 0.32, exposure: 0.18, roll: 0.06, highTint: [0.03, 0.02, -0.02] }
})
