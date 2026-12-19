import { defineFilter } from '../define'

export default defineFilter({
  id: 'midnight-drive',
  name: 'Midnight Drive',
  category: 'Cinematic',
  grade: { exposure: -0.35, contrast: 0.2, temperature: -0.3, shadowTint: [0.01, -0.01, 0.06], highTint: [0.05, 0.01, -0.02] }
})
