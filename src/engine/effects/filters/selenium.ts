import { defineFilter } from '../define'

export default defineFilter({
  id: 'selenium',
  name: 'Selenium',
  category: 'Black & White',
  grade: { mono: [0.35, 0.5, 0.15], contrast: 0.2, shadowTint: [0.025, -0.005, 0.04] }
})
