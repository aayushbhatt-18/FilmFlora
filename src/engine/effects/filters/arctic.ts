import { defineFilter } from '../define'

export default defineFilter({
  id: 'arctic',
  name: 'Arctic',
  category: 'Cool',
  popular: true,
  grade: { temperature: -0.35, saturation: -0.15, exposure: 0.15 }
})
