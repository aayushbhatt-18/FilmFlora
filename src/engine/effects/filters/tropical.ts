import { defineFilter } from '../define'

export default defineFilter({
  id: 'tropical',
  name: 'Tropical',
  category: 'Vivid',
  grade: { saturation: 0.45, hueShift: 5, exposure: 0.1, temperature: 0.06 }
})
