import { defineFilter } from '../define'

export default defineFilter({
  id: 'soft-matte',
  name: 'Soft Matte',
  category: 'Matte',
  popular: true,
  grade: { fade: 0.16, contrast: -0.12, gamma: 0.95 }
})
