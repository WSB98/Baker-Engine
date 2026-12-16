import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const page = (path: string) => resolve(import.meta.dirname, path)

/**
 * The engine has no app of its own: the dev server serves the dev pages, which exercise each
 * layer in a real browser. Port 5180, so Churn's dev server on 5173 is never in the way.
 */
export default defineConfig({
  server: { port: 5180, strictPort: true },
  build: {
    target: 'es2023',
    // three.js alone is ~550 kB minified; the real budget is gzip size (docs/ARCHITECTURE.md).
    chunkSizeWarningLimit: 700,
    rollupOptions: { input: { index: page('index.html'), stage: page('dev/stage.html'), loaf: page('dev/loaf.html'), park: page('dev/park.html'), rabbit: page('dev/rabbit.html'), post: page('dev/post.html'), icons: page('dev/icons.html') } },
  },
  test: {
    include: ['test/**/*.test.ts'],
  },
})
