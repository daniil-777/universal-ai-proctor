import { fileURLToPath } from 'node:url'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const READERS = fileURLToPath(new URL('../packages/document-intelligence/src', import.meta.url))

/** Where `docsight serve` listens by default (spec/08). The dev server forwards API calls there. */
const API_ORIGIN = process.env.DOCSIGHT_API_ORIGIN ?? 'http://127.0.0.1:8765'

export default defineConfig({
  // Relative asset URLs: the service writes <base href> into index.html, so one build works at / and under a
  // proxy's path such as /docsight/ (hosted mode).
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      // Cueveris's on-device readers, from source as the main frontend uses them (frontend/vite.config.ts).
      '@cueveris/document-intelligence': READERS,
    },
  },
  // The reading worker and the readers' own workers are ES modules.
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@huggingface/transformers'] },
  server: {
    host: '127.0.0.1',
    port: 5173,
    fs: { allow: [fileURLToPath(new URL('.', import.meta.url)), READERS] },
    proxy: {
      '/v1': API_ORIGIN,
      '/health': API_ORIGIN,
      '/ready': API_ORIGIN,
      '/version': API_ORIGIN,
    },
  },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true },
  build: {
    // The static web app that GitHub Pages serves under /universal-ai-proctor/docsight/ (scripts/build-pages.mjs).
    outDir: fileURLToPath(new URL('./dist', import.meta.url)),
    emptyOutDir: true,
    // No source maps in the wheel: they would carry sources and, later, document text in fixtures.
    sourcemap: false,
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 600,
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    css: false,
    restoreMocks: true,
  },
})
