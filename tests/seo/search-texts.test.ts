// Texts search engines show: documentation front matter, blog titles, page headings;
// and what the public blog pages may load in the browser.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import matter from 'gray-matter'
import { extractPage } from '../../lib/seo/doctor/extract'
import { LIMITS } from '../../lib/seo/doctor/checks'
import { containsKeyword, focusKeyword } from '../../lib/seo/keywords'
import { SEO_LANGS } from '../../lib/seo/config'
import { PAGE_META } from '../../lib/seo/page-meta'
// The dictionaries are read as text (importing them would pull in the React i18n hooks).
function dict(file: string): Record<string, Record<string, string>> {
  const src = fs.readFileSync(`${file}.ts`, 'utf8')
  const out: Record<string, Record<string, string>> = {}
  for (const l of ['en', 'ar', 'fr', 'tr']) {
    const start = src.search(new RegExp(`^  ${l}: \\{`, 'm'))
    if (start < 0) continue
    const body = src.slice(start, src.indexOf('\n  }', start))
    out[l] = Object.fromEntries([...body.matchAll(/^    (\w+): ("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'),?$/gm)]
      .map(m => [m[1], m[2].slice(1, -1).replace(/\\n/g, ' ').replace(/\\(.)/g, '$1')]))
  }
  return out
}
const docsStrings = dict('locales/docs')
const home = dict('locales/public/home')
const about = dict('locales/public/about')
const pricing = dict('locales/public/pricing')
const features = dict('locales/public/features')
const integrations = dict('locales/public/integrations')
const support = dict('locales/public/support')
const affiliates = dict('locales/public/affiliates')
const academy = dict('locales/public/academy')
const blog = dict('locales/public/blog')
const status = dict('locales/public/status')
const migrate = dict('locales/dashboard/whitelabel-migrate/migrate-public')

const okTitle = (s: string) => s.length >= LIMITS.titleMin && s.length <= LIMITS.titleMax
const okDesc = (s: string) => s.length >= LIMITS.descMin && s.length <= LIMITS.descMax

function docs(lang: 'ar' | 'en'): string[] {
  const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.md') ? [path.join(d, e.name)] : []))
  return walk(path.join('content/docs', lang))
}

for (const lang of ['ar', 'en'] as const) {
  test(`docs (${lang}): titles and descriptions fit a search result and are unique`, () => {
    const S = docsStrings[lang]
    assert.ok(okTitle(S.homeSeoTitle) && okDesc(S.homeSeoDescription))
    const files = docs(lang)
    assert.ok(files.length > 60)
    const titles = new Map<string, string>()
    const bad: string[] = []
    for (const f of files) {
      const { data } = matter(fs.readFileSync(f, 'utf8'))
      const base = String(data.seo_title || data.title)
      const name = String(data.slug).startsWith('api/') && !/\bAPI\b/.test(base) ? `${base} (API)` : base
      const title = `${name} · ${S.docsTitle}`
      const desc = String(data.seo_description || data.description)
      if (!okTitle(title)) bad.push(`${f}: title ${title.length}: ${title}`)
      if (!okDesc(desc)) bad.push(`${f}: description ${desc.length}`)
      if (titles.has(title)) bad.push(`${f}: same title as ${titles.get(title)}`)
      titles.set(title, f)
    }
    assert.deepEqual(bad, [])
  })
}

test('default page titles are not too short', () => {
  for (const [p, m] of Object.entries(PAGE_META)) for (const l of SEO_LANGS) assert.ok(m[l].title.length >= LIMITS.titleMin, `${p} ${l}: ${m[l].title}`)
})

test('blog posts have a search title that fits with the brand', () => {
  for (const l of SEO_LANGS) for (let n = 1; n <= 7; n++) {
    const title = `${blog[l][`post${n}_seo`]} | WABEK`
    assert.ok(okTitle(title), `${l} post${n} ${title.length}: ${title}`)
  }
})

test('the heading of every main page names its focus keyword', () => {
  const H: [string, Record<string, Record<string, string>>, string[]][] = [
    ['/', home, ['hero_badge', 'hero_title1', 'hero_title2', 'hero_title3']], ['/about', about, ['hero_eyebrow', 'hero_title']],
    ['/pricing', pricing, ['hero_eyebrow', 'title']], ['/features', features, ['hero_eyebrow', 'feat_title']],
    ['/integrations', integrations, ['hero_eyebrow', 'integ_title']], ['/support', support, ['hero_eyebrow', 'support_title']],
    ['/affiliates', affiliates, ['eyebrow', 'title']], ['/academy', academy, ['hero_eyebrow', 'title']],
    ['/blog', blog, ['hero_eyebrow', 'mk_blog_h1']], ['/migrate', migrate, ['eyebrow', 'title']], ['/status', status, ['title']],
  ]
  for (const [p, table, keys] of H) for (const l of SEO_LANGS) {
    const d = table[l]
    const h1 = keys.map(k => { assert.ok(d[k], `${p} ${l} ${k}`); return d[k] }).join(' ').replace('{name}', 'WABEK')
    assert.ok(containsKeyword(h1, focusKeyword(p, l)!, l), `${p} ${l}: "${focusKeyword(p, l)}" not in "${h1}"`)
  }
})

test('the browser never gets every article: blog pages import only types and load the text on demand', () => {
  for (const f of ['pages/blog/index.tsx', 'pages/blog/[slug].tsx', 'components/marketing/blog.tsx']) {
    const src = fs.readFileSync(f, 'utf8')
    for (const m of src.matchAll(/^import (?!type )[^\n]*from '([^']+)'/gm)) {
      assert.ok(!/blog-(posts|translations|server)$/.test(m[1]), `${f} imports ${m[1]}`)
    }
  }
})

test('the Doctor skips polyfills no modern browser downloads, and Cloudflare endpoints', () => {
  const html = '<html><head><script defer="" noModule="" src="/_next/static/chunks/polyfills-1.js"></script><script src="/_next/static/chunks/main-1.js"></script></head>'
    + '<body><a href="/cdn-cgi/l/email-protection#a4d7">mail</a><a href="/pricing">p</a></body></html>'
  const url = 'https://waabek.com/about'
  const r = extractPage({ path: '/about', lang: null, kind: 'page' }, { url, status: 200, finalUrl: url, chain: [], ms: 1, html, headers: {} })
  assert.deepEqual(r.scripts, ['/_next/static/chunks/main-1.js'])
  assert.deepEqual(r.links, ['/pricing'])
})
