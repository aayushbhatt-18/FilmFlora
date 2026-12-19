import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

// Shared path aliases. `@shared` and `@engine` are process-agnostic code that is
// bundled into whichever process imports it.
const alias = {
  '@shared': resolve(__dirname, 'src/shared'),
  '@engine': resolve(__dirname, 'src/engine')
}

/** The development server injects scripts and talks over a web socket; only there the page's security policy allows it. */
const devCsp: Plugin = {
  name: 'dev-csp',
  apply: 'serve',
  transformIndexHtml: (html) => html.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace("connect-src 'self'", "connect-src 'self' ws://localhost:*")
}

export default defineConfig({
  main: {
    resolve: { alias },
    build: {
      // RNNoise ships as an ES module without saying so in its package.json: bundle it instead of requiring it.
      externalizeDeps: { exclude: ['@jitsi/rnnoise-wasm'] },
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/main/index.ts'), denoiseWorker: resolve(__dirname, 'src/main/media/denoise.worker.ts'), analysisWorker: resolve(__dirname, 'src/main/media/analysis.worker.ts'), aiWorker: resolve(__dirname, 'src/main/ai/worker.ts') }
      }
    }
  },
  preload: {
    resolve: { alias }
  },
  renderer: {
    resolve: {
      alias: { ...alias, '@renderer': resolve(__dirname, 'src/renderer/src') }
    },
    // Elements are made by our own JSX runtime, which translates their texts (src/renderer/src/i18n).
    plugins: [react({ jsxImportSource: '@renderer/i18n' }), tailwindcss(), devCsp]
  }
})
