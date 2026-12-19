import { defineFilter } from '../define'

export default defineFilter({
  id: 'washed',
  name: 'Washed',
  category: 'Matte',
  grade: { contrast: -0.25, saturation: -0.2, fade: 0.1 }
})
