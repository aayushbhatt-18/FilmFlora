import { defineFilter } from '../define'

export default defineFilter({
  id: 'dusty-rose',
  name: 'Dusty Rose',
  category: 'Vintage',
  grade: { fade: 0.12, saturation: -0.22, midTint: [0.05, -0.01, 0.01], highTint: [0.03, 0, 0.01] }
})
