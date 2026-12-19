import { defineFilter } from '../define'

export default defineFilter({
  id: 'faded-film',
  name: 'Faded Film',
  category: 'Vintage',
  grade: { fade: 0.22, roll: 0.1, saturation: -0.28, contrast: -0.08, shadowTint: [0.01, 0.01, 0.03] }
})
