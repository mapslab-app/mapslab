/** Collects the licenses of everything shipped in the build. Runs before each build. */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages as Record<string, { dev?: boolean; version: string; license?: string }>
const sections = Object.entries(lock).filter(([path, p]) => path && !p.dev).map(([path, p]) => {
  const texts = readdirSync(path).filter((f) => /^(licen[sc]e|notice|copying)/i.test(f)).map((f) => readFileSync(join(path, f), 'utf8').trim())
  if (!texts.length) console.warn(`${path} ships no license file (${p.license})`)
  return `${path.replace(/^.*node_modules\//, '')} ${p.version} (${p.license ?? 'see below'})\n\n${texts.join('\n\n')}`
})
mkdirSync('public', { recursive: true })
writeFileSync('public/THIRD_PARTY_NOTICES.txt', sections.join(`\n\n${'-'.repeat(72)}\n\n`) + '\n')
console.log(`${sections.length} packages listed`)
