import { defineFilter } from '../define'

export default defineFilter({
  id: 'cine-teal',
  name: 'Cine Teal',
  category: 'Cinematic',
  popular: true,
  grade: { contrast: 0.18, tealOrange: 0.55, shadowTint: [-0.02, 0.01, 0.03], fade: 0.04 }
})
