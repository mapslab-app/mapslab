/** Collects the licenses of everything shipped in the build. Runs before each build. */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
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

/** Some MIT packages name their license only in package.json. */
function fallback(path: string, license?: string): string {
  if (license !== 'MIT') throw new Error(`${path} (${license}) ships no license text; add it by hand`)
  const { author, repository } = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'))
  const source = typeof repository === 'string' ? repository : repository?.url
  return `Copyright (c) ${typeof author === 'string' ? author : (author?.name ?? 'the authors')}\n${source ?? ''}\n\n${MIT}`
}

/** Only a development package here, but three ships a copy of its decoder, which the landing page uses. */
const COPIED = 'node_modules/meshoptimizer'

const sections = Object.entries(lock).filter(([path, p]) => path && !path.includes('/@types/') && (!p.dev || path === COPIED)).map(([path, p]) => {
  const texts = licenseFiles(path)
  const body = texts.length ? texts.join('\n\n') : fallback(path, p.license)
  return `${path.replace(/^.*node_modules\//, '')} ${p.version} (${p.license})\n\n${body}`
})
mkdirSync('public', { recursive: true })
writeFileSync('public/THIRD_PARTY_NOTICES.txt', sections.join(`\n\n${'-'.repeat(72)}\n\n`) + '\n')
console.log(`${sections.length} packages listed`)
