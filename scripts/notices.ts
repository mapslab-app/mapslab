/** Collects the licenses of everything shipped in the build. Runs before each build. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

type Locked = { dev?: boolean; version: string; license?: string }
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages as Record<string, Locked>

/** Compiled packages keep the licenses of the code inside them in subfolders. */
const licenseFiles = (path: string) =>
  readdirSync(path, { recursive: true, encoding: 'utf8' })
    .filter((f) => !f.includes('node_modules') && /(^|\/)(licen[sc]e|notice|copying)[^/]*$/i.test(f))
    .sort()
    .map((f) => readFileSync(join(path, f), 'utf8').trim())

const MIT = readFileSync('scripts/mit.txt', 'utf8').trim()

/** Some packages name their license only in package.json. `scripts/licenses` holds the texts from their repositories. */
function fallback(path: string, license?: string): string {
  const saved = `scripts/licenses/${path.replace(/^.*node_modules\//, '')}.txt`
  if (existsSync(saved)) return readFileSync(saved, 'utf8').trim()
  if (license !== 'MIT') throw new Error(`${path} (${license}) ships no license text; add it to scripts/licenses`)
  const { author, repository } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
  const source = typeof repository === 'string' ? repository : repository?.url
  return `Copyright (c) ${typeof author === 'string' ? author : (author?.name ?? 'the authors')}\n${source ?? ''}\n\n${MIT}`
}

const sections = Object.entries(lock).filter(([path, p]) => path && !path.includes('/@types/') && !p.dev).map(([path, p]) => {
  const texts = licenseFiles(path)
  const body = texts.length ? texts.join('\n\n') : fallback(path, p.license)
  return `${path.replace(/^.*node_modules\//, '')} ${p.version} (${p.license})\n\n${body}`
})
// opentype.js carries a copy of this one without naming its license.
sections.push(`tiny-inflate 1.0.3 (MIT), inside opentype.js\n\n${readFileSync('scripts/licenses/tiny-inflate.txt', 'utf8').trim()}`)
mkdirSync('public', { recursive: true })
writeFileSync('public/THIRD_PARTY_NOTICES.txt', sections.join(`\n\n${'-'.repeat(72)}\n\n`) + '\n')
console.log(`${sections.length} packages listed`)
