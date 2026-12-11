#!/usr/bin/env node
// Real content dates for sitemap.xml <lastmod>: the last commit that changed
// each public page (its page file and the locale files it imports) and each
// documentation page. Writes lib/seo/lastmod.generated.json.
//
// Runs at prebuild. On a shallow clone (dates would be wrong) or without git
// it keeps the committed file. `--force` writes anyway.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const ROOT = process.cwd()
const OUT = path.join(ROOT, 'lib/seo/lastmod.generated.json')
const force = process.argv.includes('--force')

function git(args) {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
}

try {
  if (!force && git(['rev-parse', '--is-shallow-repository']) === 'true') {
    console.log('[seo lastmod] shallow clone: keeping the committed dates')
    process.exit(0)
  }
} catch {
  console.log('[seo lastmod] git not available: keeping the committed dates')
  process.exit(0)
}

const lastDate = files => {
  const existing = files.filter(f => fs.existsSync(path.join(ROOT, f)))
  if (!existing.length) return undefined
  try {
    const out = git(['log', '-1', '--format=%cI', '--', ...existing])
    return out ? out.slice(0, 10) : undefined
  } catch { return undefined }
}

/** Page file + the locale dictionaries and marketing data it imports. */
function pageFiles(route) {
  const base = route === '/' ? 'pages/index' : 'pages' + route
  const page = [base + '.tsx', base + '/index.tsx'].find(f => fs.existsSync(path.join(ROOT, f)))
  if (!page) return []
  const src = fs.readFileSync(path.join(ROOT, page), 'utf8')
  const deps = [...src.matchAll(/from '@\/(locales\/[^']+|lib\/marketing\/[^']+|components\/marketing\/[^']+)'/g)].map(m => m[1])
  const resolved = deps.flatMap(d => ['.ts', '.tsx', '/index.ts'].map(ext => d + ext)).filter(f => fs.existsSync(path.join(ROOT, f)))
  return [page, ...resolved]
}

const ROUTES = ['/', '/features', '/pricing', '/integrations', '/migrate', '/about', '/support', '/affiliates', '/academy', '/blog', '/status',
  '/legal', '/legal/privacy', '/legal/terms', '/legal/refund', '/legal/license', '/legal/accessibility']

const routes = {}
for (const r of ROUTES) { const d = lastDate(pageFiles(r)); if (d) routes[r] = d }

const docs = {}
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'content/docs/manifest.json'), 'utf8'))
for (const section of manifest.sections || []) {
  for (const p of section.pages || []) {
    for (const lang of ['ar', 'en']) {
      const f = ['.md', '.mdx'].map(ext => `content/docs/${lang}/${p.slug}${ext}`)
      const d = lastDate(f)
      if (d) docs[`${lang}/${p.slug}`] = d
    }
  }
}
// Docs home: the newest docs page.
for (const lang of ['ar', 'en']) {
  const dates = Object.entries(docs).filter(([k]) => k.startsWith(lang + '/')).map(([, v]) => v).sort()
  if (dates.length) docs[`${lang}/`] = dates[dates.length - 1]
}

fs.writeFileSync(OUT, JSON.stringify({ routes, docs }, null, 2) + '\n')
console.log(`[seo lastmod] ${Object.keys(routes).length} pages, ${Object.keys(docs).length} docs pages`)
