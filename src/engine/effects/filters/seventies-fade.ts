import { defineFilter } from '../define'

export default defineFilter({
  id: 'seventies-fade',
  name: 'Seventies Fade',
  category: 'Vintage',
  grade: { temperature: 0.3, fade: 0.16, roll: 0.12, saturation: -0.08, midTint: [0.03, 0.02, -0.03] }
})
