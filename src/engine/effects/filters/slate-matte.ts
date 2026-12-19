import { defineFilter } from '../define'

export default defineFilter({
  id: 'slate-matte',
  name: 'Slate Matte',
  category: 'Matte',
  grade: { fade: 0.18, saturation: -0.3, shadowTint: [-0.01, 0, 0.03], contrast: 0.05 }
})
