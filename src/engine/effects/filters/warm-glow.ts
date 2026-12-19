import { defineFilter } from '../define'

export default defineFilter({
  id: 'warm-glow',
  name: 'Warm Glow',
  category: 'Warm',
  popular: true,
  grade: { temperature: 0.25, saturation: 0.12, gamma: 0.93 }
})
