import { defineFilter } from '../define'

export default defineFilter({
  id: 'sepia-tone',
  name: 'Sepia Tone',
  category: 'Vintage',
  popular: true,
  grade: { mono: [0.35, 0.5, 0.15], midTint: [0.12, 0.03, -0.11], highTint: [0.04, 0.01, -0.05] }
})
