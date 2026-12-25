import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, loadEnv } from 'vite'
import { contentPolicy } from './csp.ts'

const geocoders = (own?: string) => (own ? [new URL(own).origin] : ['https://nominatim.openstreetmap.org', 'https://photon.komoot.io'])

export default defineConfig(({ mode }) => ({
  base: './',
  // Models are built in a worker, which this policy does not reach. The page itself only loads the map and searches for places.
  plugins: [svelte(), contentPolicy(['https://tiles.openfreemap.org', ...geocoders(process.env.VITE_NOMINATIM_URL || loadEnv(mode, process.cwd()).VITE_NOMINATIM_URL)])],
  // Pre-bundling would separate the decoder from its .wasm file.
  optimizeDeps: { exclude: ['@jsquash/webp'] },
  worker: { format: 'es' },
  build: { target: 'es2023' },
}))
