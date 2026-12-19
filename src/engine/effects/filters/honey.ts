import { defineFilter } from '../define'

export default defineFilter({
  id: 'honey',
  name: 'Honey',
  category: 'Warm',
  grade: { temperature: 0.4, fade: 0.05, midTint: [0.03, 0.02, -0.04] }
})
