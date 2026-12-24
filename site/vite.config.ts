import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/** The landing page. It is served from ./start/ below the app, so "../" is the app. */
export default defineConfig({
  root: here('.'),
  base: './',
  cacheDir: here('../node_modules/.vite-site'),
  build: { target: 'es2023', outDir: here('dist'), emptyOutDir: true, assetsInlineLimit: 0 },
})
