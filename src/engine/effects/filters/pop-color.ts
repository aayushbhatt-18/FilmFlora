import { defineFilter } from '../define'

export default defineFilter({
  id: 'pop-color',
  name: 'Pop Color',
  category: 'Vivid',
  popular: true,
  grade: { saturation: 0.55, contrast: 0.1 }
})
