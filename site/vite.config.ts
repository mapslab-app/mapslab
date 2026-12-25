import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { contentPolicy } from '../csp.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** The landing page. It is served from ./start/ below the app, so "../" is the app. */
export default defineConfig({
  root: here('.'),
  base: './',
  // The compressed 3D model is unpacked by WebAssembly.
  plugins: [contentPolicy([], ["'wasm-unsafe-eval'"])],
  cacheDir: here('../node_modules/.vite-site'),
  build: { target: 'es2023', outDir: here('dist'), emptyOutDir: true, assetsInlineLimit: 0 },
})
