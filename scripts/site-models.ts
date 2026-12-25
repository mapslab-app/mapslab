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
    const { glb, light, facts } = await buildSlab(name, CACHE)
    writeFileSync(`${CACHE}/slabs/${name}.glb`, glb)
    writeFileSync(`${CACHE}/slabs/${name}.json`, JSON.stringify(facts, null, 1))
    // Only this one ships; the others exist to be photographed. In full it takes 22 MB.
    if (name === 'amsterdam') {
      const small = await light()
      writeFileSync('site/public/models/amsterdam.glb', small)
      console.log('for the page', `${(small.length / 1e6).toFixed(2)} MB`)
    }
    console.log(name, `${(glb.length / 1e6).toFixed(2)} MB`, facts.triangles, facts.height, facts.detail, facts.layers.join(','))
  }
} finally {
  await vite.close()
}
