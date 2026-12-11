// Default titles/descriptions of every public page in the four languages:
// lengths, uniqueness, language, focus keyword, no claims or competitor names.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DESC_MAX, DESC_MIN, PAGE_META, TITLE_MAX, SITE_DEFAULTS } from '../../lib/seo/page-meta'
import { KEYWORD_MAP, containsKeyword, focusKeyword, foldText, trackedKeywordDefaults } from '../../lib/seo/keywords'
import { SEO_LANGS, normalizeSeoConfig } from '../../lib/seo/config'
import { buildPageHead } from '../../lib/seo/head'

const STATIC = ['/', '/features', '/pricing', '/integrations', '/migrate', '/about', '/support', '/affiliates', '/academy', '/blog', '/status',
  '/legal', '/legal/privacy', '/legal/terms', '/legal/refund', '/legal/license', '/legal/accessibility']
const AR = /[؀-ۿ]/
const COMPETITORS = /hubspot|zoho|pipedrive|salesforce|bitrix|kommo|wati|respond\.io|manychat|twilio|interakt|aisensy/i

test('every public page has a title and description in ar, en, fr and tr', () => {
  for (const p of STATIC) for (const l of SEO_LANGS) {
    assert.ok(PAGE_META[p]?.[l]?.title, `${p} ${l} title`)
    assert.ok(PAGE_META[p]?.[l]?.description, `${p} ${l} description`)
  }
})

test(`titles ≤ ${TITLE_MAX} characters, descriptions ${DESC_MIN}–${DESC_MAX}`, () => {
  for (const [p, m] of Object.entries(PAGE_META)) for (const l of SEO_LANGS) {
    const { title, description } = m[l]
    assert.ok(title.length <= TITLE_MAX, `${p} ${l} title ${title.length}: ${title}`)
    assert.ok(description.length >= DESC_MIN && description.length <= DESC_MAX, `${p} ${l} description ${description.length}`)
  }
})

test('titles and descriptions are unique within each language', () => {
  for (const l of SEO_LANGS) {
    const titles = Object.values(PAGE_META).map(m => m[l].title)
    const descs = Object.values(PAGE_META).map(m => m[l].description)
    assert.equal(new Set(titles).size, titles.length, `${l} titles`)
    assert.equal(new Set(descs).size, descs.length, `${l} descriptions`)
  }
})

test('Arabic text is Arabic; other languages are not', () => {
  for (const [p, m] of Object.entries(PAGE_META)) {
    assert.ok(AR.test(m.ar.title) && AR.test(m.ar.description), `${p} ar`)
    for (const l of ['en', 'fr', 'tr'] as const) assert.ok(!AR.test(m[l].title) && !AR.test(m[l].description), `${p} ${l}`)
  }
})

test('the focus keyword of each page is in its title and description', () => {
  for (const [p, byLang] of Object.entries(KEYWORD_MAP)) for (const l of SEO_LANGS) {
    const kw = byLang[l]?.[0]
    assert.ok(kw, `${p} ${l} focus keyword`)
    assert.ok(containsKeyword(PAGE_META[p][l].title, kw!, l), `${p} ${l} title lacks "${kw}"`)
    assert.ok(containsKeyword(PAGE_META[p][l].description, kw!, l), `${p} ${l} description lacks "${kw}"`)
  }
})

test('no competitor names, numbers presented as stats, ratings or reviews in public copy', () => {
  for (const [p, m] of Object.entries(PAGE_META)) for (const l of SEO_LANGS) {
    const text = m[l].title + ' ' + m[l].description
    assert.ok(!COMPETITORS.test(text), `${p} ${l}: competitor name`)
    assert.ok(!/\d{2,}|★|rating|review/i.test(text), `${p} ${l}: number or rating claim: ${text}`)
  }
})

test('keyword map: no stuffing (≤ 5 per page and language), folded matching works', () => {
  for (const [p, byLang] of Object.entries(KEYWORD_MAP)) for (const [l, kws] of Object.entries(byLang)) {
    assert.ok(kws!.length <= 5, `${p} ${l}`)
    assert.equal(new Set(kws!.map(k => foldText(k, l))).size, kws!.length, `${p} ${l} duplicates`)
  }
  assert.ok(containsKeyword('نظام CRM واتساب للأعمال', 'CRM واتساب', 'ar'))
  assert.ok(containsKeyword('Programme d’affiliation', "programme d'affiliation", 'fr'))
  assert.ok(containsKeyword('ORTAKLIK PROGRAMI', 'ortaklık programı', 'tr'))
  assert.equal(focusKeyword('/legal/terms', 'en'), null)
  const rows = trackedKeywordDefaults()
  assert.ok(rows.some(r => r.kw === 'WhatsApp CRM' && r.lang === 'en' && r.focus))
  assert.ok(rows.some(r => r.kw === 'تأكيد الطلبات عبر واتساب'))
})

test('page head: code defaults win over page props, admin overrides win over both', () => {
  // withSeo attaches the rendered page's code defaults (pageDefaults) to the config.
  const config = { ...normalizeSeoConfig({ pages: { '/pricing': { title: { fr: 'Titre admin' } } } }, 'https://waabek.com'), pageDefaults: { '/pricing': PAGE_META['/pricing'] } }
  const en = buildPageHead({ config, path: '/pricing', urlLang: 'en', lang: 'en', title: 'Old page title', description: 'old' })
  assert.equal(en.title, PAGE_META['/pricing'].en.title)
  assert.equal(en.description, PAGE_META['/pricing'].en.description)
  const fr = buildPageHead({ config, path: '/pricing', urlLang: 'fr', lang: 'fr', title: 'x' })
  assert.equal(fr.title, 'Titre admin')
  assert.equal(en.canonical, 'https://waabek.com/pricing?lang=en')
  assert.deepEqual(en.alternates.map(a => a.hrefLang), ['ar', 'en', 'fr', 'tr', 'x-default'])
  assert.equal(en.alternates.find(a => a.hrefLang === 'x-default')!.href, 'https://waabek.com/pricing')
  // Built-in share image per language when the admin sets none.
  assert.equal(en.meta.find(m => m.key === 'og:image')!.content, 'https://waabek.com/og/wabek-og-en.jpg')
  assert.equal(en.meta.find(m => m.key === 'twitter:card')!.content, 'summary_large_image')
})

test('site defaults per language come from code when the admin left them empty; the old 404 og_image is ignored', () => {
  const c = normalizeSeoConfig({ seo: { site_title: 'WABEK | WhatsApp Business Automation Platform', og_image: 'https://waabek.com/og-image.jpg' } }, 'https://waabek.com')
  for (const l of SEO_LANGS) assert.equal(c.defaults[l].title, SITE_DEFAULTS[l].title)
  assert.equal(c.ogImage, '')
  assert.equal(c.organization.legalName, 'WEBEK LTD')
  assert.equal(c.organization.email, 'support@waabek.com')
})
