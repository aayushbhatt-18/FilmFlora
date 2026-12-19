import { defineFilter } from '../define'

export default defineFilter({
  id: 'noir',
  name: 'Noir',
  category: 'Black & White',
  popular: true,
  grade: { mono: [0.5, 0.4, 0.1], contrast: 0.55, exposure: -0.2 }
})
