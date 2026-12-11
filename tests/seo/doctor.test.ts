// SEO Doctor: page extraction, checks and fixers (pure functions).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractPage } from '../../lib/seo/doctor/extract'
import {
  computeScore, diffIssues, duplicateIssues, hreflangIssues, imageIssues, imageSize, linkIssues, pageIssues, robotsIssues,
  runChecks, settingsIssues, sitemapIssues, suggestRedirect, type SiteContext,
} from '../../lib/seo/doctor/checks'
import { applyChanges, getAt, metaProblems, parseFixSpec, planFix, setAt, templateMeta } from '../../lib/seo/doctor/fixes'
import type { DoctorTarget, PageRecord } from '../../lib/seo/doctor/types'
import { defaultRobotsTxt } from '../../lib/seo/config'
import { PAGE_META } from '../../lib/seo/page-meta'

const SITE = 'https://waabek.com'

function html(o: { lang?: string; dir?: string; title?: string; desc?: string; canonical?: string; robots?: string; h1?: string[]; alts?: [string, string][]; og?: boolean; ld?: string; body?: string } = {}) {
  const alts = (o.alts || []).map(([l, h]) => `<link rel="alternate" hreflang="${l}" href="${h}">`).join('')
  return `<!doctype html><html lang="${o.lang ?? 'en'}" dir="${o.dir ?? 'ltr'}"><head><meta name="viewport" content="width=device-width">
<title>${o.title ?? ''}</title>${o.desc !== undefined ? `<meta name="description" content="${o.desc}">` : ''}
${o.robots ? `<meta name="robots" content="${o.robots}">` : ''}${o.canonical ? `<link rel="canonical" href="${o.canonical}">` : ''}${alts}
${o.og === false ? '' : '<meta property="og:title" content="t"><meta property="og:description" content="d"><meta property="og:image" content="https://waabek.com/og/wabek-og-en.jpg"><meta property="og:url" content="u"><meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="t">'}
${o.ld ?? ''}</head><body>${(o.h1 ?? ['Heading']).map(h => `<h1>${h}</h1>`).join('')}${o.body ?? ''}<p>${'word '.repeat(300)}</p></body></html>`
}

const ALL = (path: string): [string, string][] => [['ar', SITE + path], ['en', SITE + path + '?lang=en'], ['fr', SITE + path + '?lang=fr'], ['tr', SITE + path + '?lang=tr'], ['x-default', SITE + path]]

function page(t: Partial<DoctorTarget> & { path: string }, h: string, status = 200): PageRecord {
  const target: DoctorTarget = { lang: null, kind: 'page', ...t }
  const url = SITE + t.path + (target.lang ? `?lang=${target.lang}` : '')
  return extractPage(target, { url, status, finalUrl: url, chain: [], ms: 100, html: h, headers: {} })
}

function ctx(pages: PageRecord[], extra: Partial<SiteContext> = {}): SiteContext {
  return {
    siteUrl: SITE, pages, robotsTxt: defaultRobotsTxt(SITE), sitemapXml: '<urlset></urlset>', sitemapStatus: 200,
    images: {}, linkStatus: {}, scriptKB: {}, settings: {}, overridable: p => !p.startsWith('/docs') && !p.startsWith('/en/docs'),
    knownPaths: ['/', '/pricing', '/features', '/blog/whatsapp-crm-guide'], ...extra,
  }
}

const good = (path: string, lang: 'en' | null = 'en') => {
  const m = PAGE_META[path]?.[lang || 'ar']
  return page({ path, lang }, html({
    lang: lang || 'ar', dir: lang ? 'ltr' : 'rtl', title: m?.title, desc: m?.description,
    canonical: SITE + path + (lang ? `?lang=${lang}` : ''), alts: ALL(path), h1: [lang ? 'WhatsApp CRM for teams' : 'نظام CRM واتساب'],
    ld: '<script type="application/ld+json">{"@context":"https://schema.org","@type":"WebSite","name":"W","url":"https://waabek.com"}</script>',
  }))
}

test('extractPage reads head, links, images and JSON-LD', () => {
  const p = page({ path: '/x', lang: 'en' }, html({
    title: 'T', desc: 'D', canonical: SITE + '/x?lang=en', alts: ALL('/x'),
    body: '<a href="/pricing">p</a><a href="https://waabek.com/features?lang=en">f</a><a href="https://other.test">o</a><a href="mailto:a@b.c">m</a><img src="a.png"><img src="b.png" alt="" width="1" height="2">',
    ld: '<script type="application/ld+json">{"@type":"Organization","name":"x"}</script><script type="application/ld+json">{bad</script>',
  }))
  assert.equal(p.title, 'T')
  assert.deepEqual(p.links.sort(), ['/features?lang=en', '/pricing'])
  assert.equal(p.imgNoAlt, 1)
  assert.equal(p.imgNoSize, 1)
  assert.equal(p.jsonLdParseErrors, 1)
  assert.ok(p.jsonLd.problems.some(x => /missing url/.test(x)))
  assert.equal(p.hreflang.length, 5)
})

test('a well-formed page has no errors or warnings', () => {
  const issues = pageIssues(good('/pricing'), ctx([]))
  assert.deepEqual(issues.filter(i => i.severity !== 'notice').map(i => i.check), [])
})

test('page checks: title/description, language, H1, canonical, noindex, hreflang, share tags', () => {
  const bad = page({ path: '/pricing', lang: null }, html({
    lang: 'en', dir: 'ltr', title: 'Pricing plans that are far too long for any search result page to show', desc: 'short',
    canonical: '/pricing', robots: 'noindex', h1: [], og: false,
  }))
  const checks = pageIssues(bad, ctx([])).map(i => i.check)
  for (const c of ['title_long', 'title_lang', 'desc_short', 'desc_lang', 'h1_missing', 'canonical_relative', 'noindex_public', 'html_lang_mismatch', 'html_dir_mismatch', 'og_missing', 'twitter_missing']) {
    assert.ok(checks.includes(c), c)
  }
  const fix = pageIssues(bad, ctx([])).find(i => i.check === 'title_long')!.fix
  assert.deepEqual(fix, { type: 'page_meta', path: '/pricing', lang: 'ar', fields: ['title'] })
  // Docs pages cannot take overrides: their title issues need a code change.
  const docs = page({ path: '/docs/x', lang: null, kind: 'docs', docsLang: 'ar' }, html({ lang: 'ar', dir: 'rtl', title: '', desc: 'x' }))
  assert.ok(pageIssues(docs, ctx([])).find(i => i.check === 'title_missing')!.code)
})

test('focus keyword missing from title and description', () => {
  const p = page({ path: '/pricing', lang: 'en' }, html({ title: 'Plans and prices for teams | WABEK', desc: 'x'.repeat(150), canonical: SITE + '/pricing?lang=en', alts: ALL('/pricing') }))
  const checks = pageIssues(p, ctx([])).map(i => i.check)
  assert.ok(checks.includes('kw_title'))
  assert.ok(checks.includes('kw_desc'))
})

test('duplicate titles across pages of one language; hreflang must be reciprocal', () => {
  const a = good('/pricing')
  const b = good('/features')
  b.title = a.title
  const dups = duplicateIssues([a, b])
  assert.equal(dups.length, 1)
  assert.equal(dups[0].page, '/features')
  assert.equal(dups[0].fix!.type, 'page_meta')

  const ar = good('/pricing', null)
  const en = good('/pricing')
  en.hreflang = en.hreflang.filter(h => h.lang !== 'ar' && h.lang !== 'x-default')
  const issues = hreflangIssues([ar, en], SITE)
  assert.ok(issues.some(i => i.page === '/pricing' && i.lang === 'ar' && i.check === 'hreflang_return'))
})

test('sitemap: missing indexable URL and listed noindex URL', () => {
  const a = good('/pricing')
  const b = good('/features')
  b.robotsMeta = 'noindex'
  const xml = `<urlset><url><loc>${SITE}/features?lang=en</loc></url></urlset>`
  const issues = sitemapIssues(ctx([a, b], { sitemapXml: xml }))
  assert.ok(issues.some(i => i.check === 'sitemap_missing' && i.page === '/pricing'))
  const bad = issues.find(i => i.check === 'sitemap_bad')!
  assert.equal(bad.page, '/features')
  assert.deepEqual(bad.fix, { type: 'page_flag', path: '/features', flag: 'exclude_sitemap', value: true })
  assert.equal(sitemapIssues(ctx([a], { sitemapXml: null, sitemapStatus: 500 }))[0].check, 'sitemap_unreachable')
})

test('robots.txt: blocking a public page or assets, missing sitemap; reset when a custom file is saved', () => {
  const robots = 'User-agent: *\nDisallow: /pricing\nDisallow: /_next/'
  const issues = robotsIssues(ctx([good('/pricing')], { robotsTxt: robots, settings: { seo: { robots_txt: robots } } }))
  const checks = issues.map(i => i.check)
  assert.ok(checks.includes('robots_blocks_page'))
  assert.ok(checks.includes('robots_blocks_assets'))
  assert.ok(checks.includes('robots_no_sitemap'))
  assert.deepEqual(issues[0].fix, { type: 'reset_robots' })
  assert.deepEqual(robotsIssues(ctx([good('/pricing')])), [], 'the default robots.txt is clean')
})

test('share image: 404, not an image, wrong size; the admin default can be reset', () => {
  const p = good('/pricing')
  p.og['og:image'] = 'https://res.cloudinary.test/logo.png'
  const issues = imageIssues(ctx([p], {
    settings: { seo: { og_image: 'https://res.cloudinary.test/logo.png' } },
    images: { 'https://res.cloudinary.test/logo.png': { status: 200, type: 'image/png', bytes: 20000, width: 512, height: 512 } },
  }))
  assert.equal(issues[0].check, 'og_image_small')
  assert.deepEqual(issues[0].fix, { type: 'set_seo_field', field: 'og_image', value: '' })
  const broken = imageIssues(ctx([good('/pricing')], { images: { 'https://waabek.com/og/wabek-og-en.jpg': { status: 404, type: 'text/html', bytes: 0 } } }))
  assert.equal(broken[0].check, 'og_image_broken')
  assert.ok(broken[0].code)
  const ok = imageIssues(ctx([good('/pricing')], { images: { 'https://waabek.com/og/wabek-og-en.jpg': { status: 200, type: 'image/jpeg', bytes: 45000, width: 1200, height: 630 } } }))
  assert.deepEqual(ok, [])
})

test('broken internal links get a redirect proposal when the target is obvious', () => {
  const p = good('/pricing')
  p.links = ['/featurez', '/nothing-like-this-at-all']
  const issues = linkIssues(ctx([p], { linkStatus: { '/featurez': 404, '/nothing-like-this-at-all': 404 } }))
  const fixable = issues.find(i => i.params?.link === '/featurez')!
  assert.deepEqual(fixable.fix, { type: 'add_redirect', from: '/featurez', to: '/features' })
  assert.ok(issues.find(i => i.params?.link === '/nothing-like-this-at-all')!.code)
  assert.equal(suggestRedirect('/Pricing/', ['/pricing']), '/pricing')
})

test('settings: corrupted value, stale defaults, missing organisation and verification', () => {
  const seo: Record<string, unknown> = { site_title: 'WABEK | WhatsApp Business Automation Platform', og_image: 'https://waabek.com/og-image.jpg', '0': '{' }
  const checks = settingsIssues(ctx([], { settings: { seo } }))
  const by = (c: string) => checks.filter(i => i.check === c)
  assert.equal(by('settings_corrupted')[0].fix!.type, 'repair_settings')
  assert.ok(by('stale_default').length >= 1)
  assert.ok(by('og_default_broken').length === 1)
  assert.equal(by('gsc_missing')[0].manual, 'analytics')
  assert.equal(by('same_as_missing').length, 1)
  assert.equal(by('lang_defaults_missing').length, 4)
  assert.equal(by('tracked_keywords').length, 1)
  assert.ok(checks.filter(i => i.safe).every(i => i.fix))
})

test('score, counts and opened/closed issues between scans', () => {
  const issues = runChecks(ctx([good('/pricing'), good('/features')]))
  const score = computeScore(issues, 2)
  assert.ok(score > 0 && score <= 100)
  assert.ok(computeScore([...issues, ...Array.from({ length: 30 }, (_, i) => ({ id: 'x' + i, check: 'h1_missing', severity: 'error' as const, page: '/pricing', lang: 'en' }))], 2) < score)
  assert.deepEqual(diffIssues([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'c' }]), { opened: ['c'], closed: ['a'] })
})

test('image size from PNG and JPEG headers', () => {
  const png = new Uint8Array(24); png.set([0x89, 0x50, 0x4e, 0x47]); png.set([0, 0, 4, 176], 16); png.set([0, 0, 2, 118], 20)
  assert.deepEqual(imageSize(png), { width: 1200, height: 630 })
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x02, 0x76, 0x04, 0xb0, 0, 0, 0, 0])
  assert.deepEqual(imageSize(jpg), { width: 1200, height: 630 })
})

/* ── fixers ── */

test('set/get at JSON paths, including redirects by source', () => {
  assert.deepEqual(setAt({ a: { b: 1 } }, ['a', 'c'], 2), { a: { b: 1, c: 2 } })
  assert.deepEqual(setAt({ a: { b: 1 } }, ['a', 'b'], null), {})
  const rules = setAt([{ from: '/x', to: '/y' }], ['@from:/z'], { from: '/z', to: '/w' })
  assert.equal(getAt(rules, ['@from:/z']) && (getAt(rules, ['@from:/z']) as { to: string }).to, '/w')
  assert.deepEqual(setAt(rules, ['@from:/x'], null), [{ from: '/z', to: '/w' }])
})

test('repair fix: preview, apply, undo', () => {
  const corrupted = { site_title: 'T', '0': '{', '1': '}' }
  const plan = planFix({ seo_settings: corrupted }, { type: 'repair_settings', key: 'seo_settings' })
  assert.equal(plan.changes.length, 1)
  assert.ok(plan.preview[0].before.includes('character keys'))
  const applied = applyChanges({ seo_settings: corrupted }, plan.changes, 'apply').values
  assert.deepEqual(applied.seo_settings, { site_title: 'T' })
  const undone = applyChanges({ seo_settings: applied.seo_settings }, plan.changes, 'undo')
  assert.deepEqual(undone.values.seo_settings, corrupted)
})

test('field fixes write over a repaired object and undo only their own field', () => {
  const state = { seo_settings: JSON.stringify({ site_title: 'x', twitter_handle: '@w' }) }
  const plan = planFix(state, { type: 'set_seo_field', field: 'og_image', value: '' })
  assert.equal(plan.noop, true, 'og_image empty already')
  const p2 = planFix(state, { type: 'set_i18n_default', lang: 'fr', title: 'Titre', description: 'Desc' })
  const v = applyChanges(state, p2.changes, 'apply').values.seo_settings as Record<string, unknown>
  assert.equal(v.twitter_handle, '@w')
  assert.deepEqual(v.i18n, { fr: { title: 'Titre', description: 'Desc' } })
  // The owner edits another field after the fix: undo still works and keeps the edit.
  const edited = { ...v, twitter_handle: '@new' }
  const undo = applyChanges({ seo_settings: edited }, p2.changes, 'undo')
  assert.equal(undo.conflicts.length, 0)
  assert.deepEqual(undo.values.seo_settings, { site_title: 'x', twitter_handle: '@new' })
  // …but if the fixed field itself changed, undo reports a conflict.
  const changed = { ...v, i18n: { fr: { title: 'Owner title', description: 'Desc' } } }
  assert.equal(applyChanges({ seo_settings: changed }, p2.changes, 'undo').conflicts.length, 1)
})

test('page_meta, redirect, page flag and tracked keyword fixes', () => {
  const meta = planFix({}, { type: 'page_meta', path: '/blog/x', lang: 'en', fields: ['title'] }, { title: 'New title | WABEK' })
  assert.deepEqual(meta.changes[0].path, ['/blog/x', 'title', 'en'])
  assert.equal(planFix({}, { type: 'page_meta', path: '/blog/x', lang: 'en', fields: ['title'] }).error, 'no title generated')

  const red = planFix({ seo_redirects: [] }, { type: 'add_redirect', from: '/featurez', to: '/features' })
  const after = applyChanges({ seo_redirects: [] }, red.changes, 'apply').values.seo_redirects as { from: string; status: number }[]
  assert.equal(after[0].from, '/featurez')
  assert.equal(after[0].status, 301)

  const flag = planFix({ seo_pages: { '/features': { noindex: true, title: { en: 'x' } } } }, { type: 'page_flag', path: '/features', flag: 'noindex', value: false })
  const pages = applyChanges({ seo_pages: { '/features': { noindex: true, title: { en: 'x' } } } }, flag.changes, 'apply').values.seo_pages
  assert.deepEqual(pages, { '/features': { title: { en: 'x' } } })

  const kws = planFix({ seo_tracked_keywords: [{ kw: 'WhatsApp bulk messaging', target: '/features' }, { kw: 'my own', target: '/' }] }, { type: 'tracked_keywords' })
  const list = kws.changes[0].after as { kw: string }[]
  assert.ok(!list.some(k => k.kw === 'WhatsApp bulk messaging'), 'stale default removed')
  assert.ok(list.some(k => k.kw === 'my own'), 'owner keyword kept')
  assert.ok(list.some(k => k.kw === 'CRM واتساب'))
})

test('robots reset clears both saved templates', () => {
  const plan = planFix({ seo_settings: { robots_txt: 'User-agent: *\nDisallow: /' }, webmaster_settings: { robots_txt: 'x', google_site_verification: 'g' } }, { type: 'reset_robots' })
  const v = applyChanges({ seo_settings: { robots_txt: 'User-agent: *\nDisallow: /' }, webmaster_settings: { robots_txt: 'x', google_site_verification: 'g' } }, plan.changes, 'apply').values
  assert.deepEqual(v.seo_settings, {})
  assert.deepEqual(v.webmaster_settings, { google_site_verification: 'g' })
})

test('template meta: page defaults first, else a title and description within limits in the right language', () => {
  assert.deepEqual(templateMeta({ path: '/pricing', lang: 'tr' }), PAGE_META['/pricing'].tr)
  for (const lang of ['ar', 'en', 'fr', 'tr'] as const) {
    const m = templateMeta({ path: '/blog/some-post', lang, h1: lang === 'ar' ? 'دليل التسويق عبر واتساب للمتاجر الإلكترونية الصغيرة والمتوسطة في المنطقة العربية' : 'A very long blog post heading about WhatsApp order confirmation for online stores in 2026', description: lang === 'ar' ? 'وصف قصير' : 'Short.' })
    assert.ok(m.title.length <= 60, `${lang} ${m.title}`)
    assert.ok(m.description.length >= 120 && m.description.length <= 160, `${lang} ${m.description.length}`)
    assert.deepEqual(metaProblems(lang, '/blog/some-post', m.title, m.description), [], lang)
  }
  assert.ok(metaProblems('ar', '/pricing', 'English only title', undefined).includes('title language'))
})

test('fix specs from the browser are validated', () => {
  assert.equal(parseFixSpec({ type: 'set_seo_field', field: '0', value: 'x' }), null)
  assert.equal(parseFixSpec({ type: 'page_meta', path: 'javascript:x', lang: 'en', fields: ['title'] }), null)
  assert.equal(parseFixSpec({ type: 'repair_settings', key: 'users' }), null)
  assert.deepEqual(parseFixSpec({ type: 'page_flag', path: '/x', flag: 'noindex', value: false }), { type: 'page_flag', path: '/x', flag: 'noindex', value: false })
})
