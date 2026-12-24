/** Builds the slabs shown on the landing page. Run: node scripts/site-models.ts [name...] */
import { mkdirSync, writeFileSync } from 'node:fs'
import { createServer } from 'vite'
import { PLACES, type PlaceName } from './site-assets/places.ts'

const CACHE = 'node_modules/.cache/mapslab-site'
const wanted = process.argv.slice(2)
mkdirSync(`${CACHE}/slabs`, { recursive: true })
const vite = await createServer({ configFile: false, cacheDir: `${CACHE}/vite-models`, appType: 'custom', server: { middlewareMode: true, ws: false, watch: null }, optimizeDeps: { noDiscovery: true }, ssr: { noExternal: ['opentype.js'] } })
try {
  const { buildSlab } = (await vite.ssrLoadModule('/scripts/site-assets/models.ts')) as typeof import('./site-assets/models.ts')
  for (const name of Object.keys(PLACES) as PlaceName[]) {
    if (wanted.length && !wanted.includes(name)) continue
    const { glb, facts } = await buildSlab(name, CACHE)
    writeFileSync(`${CACHE}/slabs/${name}.glb`, glb)
    writeFileSync(`${CACHE}/slabs/${name}.json`, JSON.stringify(facts, null, 1))
    // Only this one ships; the others exist to be photographed.
    if (name === 'amsterdam') writeFileSync('site/public/models/amsterdam.glb', glb)
    console.log(name, `${(glb.length / 1e6).toFixed(2)} MB`, facts.triangles, facts.height, facts.detail, facts.layers.join(','))
  }
} finally {
  await vite.close()
}
