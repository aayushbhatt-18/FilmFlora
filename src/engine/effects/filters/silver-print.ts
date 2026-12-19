import { defineFilter } from '../define'

export default defineFilter({
  id: 'silver-print',
  name: 'Silver Print',
  category: 'Black & White',
  grade: { mono: [0.3, 0.55, 0.15], gamma: 0.85, contrast: 0.12, midTint: [-0.005, 0, 0.012] }
})
