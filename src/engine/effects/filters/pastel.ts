import { defineFilter } from '../define'

export default defineFilter({
  id: 'pastel',
  name: 'Pastel',
  category: 'Matte',
  grade: { saturation: -0.25, gamma: 0.8, fade: 0.1, roll: 0.04 }
})
