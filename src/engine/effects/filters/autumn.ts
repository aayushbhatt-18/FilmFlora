import { defineFilter } from '../define'

export default defineFilter({
  id: 'autumn',
  name: 'Autumn',
  category: 'Warm',
  grade: { temperature: 0.3, hueShift: -8, saturation: 0.2, contrast: 0.1 }
})
