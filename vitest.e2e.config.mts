import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

// End-to-end tests drive the built Electron app (run `npm run build` first).
export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(import.meta.dirname, 'src/shared'),
      '@engine': resolve(import.meta.dirname, 'src/engine'),
      '@renderer': resolve(import.meta.dirname, 'src/renderer/src')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/e2e/**/*.e2e.ts'],
    fileParallelism: false,
    // Measurements, and limits that were skipped, are part of the result.
    silent: false,
    testTimeout: 120_000,
    hookTimeout: 180_000
  }
})
