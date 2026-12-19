import { defineFilter } from '../define'

export default defineFilter({
  id: 'charcoal',
  name: 'Charcoal',
  category: 'Black & White',
  grade: { mono: [0.2, 0.5, 0.3], contrast: 0.35, fade: 0.08, exposure: -0.1 }
})
