// JSON-LD the site generates parses and has the properties search engines require.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeSeoConfig } from '../../lib/seo/config'
import { buildPageHead, jsonLdText, mobileAppLd, offersFromPlans, techArticleLd } from '../../lib/seo/head'
import { validateJsonLd } from '../../lib/seo/doctor/jsonld'

const config = normalizeSeoConfig({ seo: { org_same_as: 'https://www.linkedin.com/company/x' } }, 'https://waabek.com')

/** Round-trip through the inline script text (what the browser and crawlers parse). */
const parsed = (v: unknown) => JSON.parse(jsonLdText(v))

test('homepage: Organization, WebSite, SoftwareApplication with offers, FAQPage, MobileApplication — all valid', () => {
  const head = buildPageHead({
    config, path: '/', urlLang: null, lang: 'ar', home: true, absoluteTitle: 'x',
    faq: [{ q: 'What is it?', a: 'A CRM.' }],
    offers: offersFromPlans([{ name: 'Free', price_monthly: 0 }, { name: 'Pro', price_monthly: '29', currency: 'usd' }]),
    mobileApps: [{ os: 'iOS', url: 'https://apps.apple.com/app/x' }, { os: 'Android', url: 'https://play.google.com/store/apps/details?id=x' }],
  })
  const types = head.jsonLd.map(j => j['@type'])
  for (const t of ['Organization', 'WebSite', 'SoftwareApplication', 'FAQPage', 'MobileApplication']) assert.ok(types.includes(t), t)
  for (const ld of head.jsonLd) {
    const r = validateJsonLd(parsed(ld))
    assert.deepEqual(r.problems, [], `${ld['@type']}: ${r.problems.join('; ')}`)
  }
  const org = head.jsonLd.find(j => j['@type'] === 'Organization')!
  assert.equal(org.legalName, 'WEBEK LTD')
  assert.deepEqual(org.sameAs, ['https://www.linkedin.com/company/x'])
  assert.equal((org.contactPoint as Record<string, unknown>).email, 'support@waabek.com')
  const web = head.jsonLd.find(j => j['@type'] === 'WebSite')!
  assert.equal('potentialAction' in web, false, 'no SearchAction: the site has no URL-addressable search')
  const app = head.jsonLd.find(j => j['@type'] === 'SoftwareApplication')!
  assert.equal((app.offers as unknown[]).length, 2)
})

test('no invented ratings or reviews anywhere', () => {
  const head = buildPageHead({ config, path: '/', urlLang: null, lang: 'en', home: true, offers: [{ name: 'P', price: 1 }], mobileApps: [{ os: 'iOS', url: 'https://a.test' }] })
  const text = JSON.stringify(head.jsonLd)
  assert.ok(!/aggregateRating|"Review"|ratingValue/i.test(text))
})

test('breadcrumbs, blog posting, tech article and mobile app are valid', () => {
  const crumbs = buildPageHead({ config, path: '/pricing', urlLang: 'fr', lang: 'fr', breadcrumbs: [{ name: 'Accueil', path: '/' }, { name: 'Tarifs', path: '/pricing' }] })
  const bc = crumbs.jsonLd.find(j => j['@type'] === 'BreadcrumbList')!
  assert.deepEqual(validateJsonLd(parsed(bc)).problems, [])
  assert.equal(((bc.itemListElement as Record<string, unknown>[])[1]).item, 'https://waabek.com/pricing?lang=fr')

  const post = buildPageHead({ config, path: '/blog/x', urlLang: null, lang: 'ar', type: 'article', title: 'Post', description: 'd', article: { published: '2026-01-02', image: '/b.png' } })
  const bp = post.jsonLd.find(j => j['@type'] === 'BlogPosting')!
  assert.deepEqual(validateJsonLd(parsed(bp)).problems, [])

  const tech = techArticleLd(config, 'https://waabek.com/en/docs/api/ai', 'en', 'AI API', 'desc', '2026-12-01', 'API')
  assert.deepEqual(validateJsonLd(parsed(tech)).problems, [])
  for (const m of mobileAppLd(config, [{ os: 'Android', url: 'https://play.google.com/x' }], 'd')) assert.deepEqual(validateJsonLd(parsed(m)).problems, [])
})

test('the validator reports missing properties, forbidden ratings and empty FAQ answers', () => {
  assert.ok(validateJsonLd({ '@context': 'https://schema.org', '@type': 'Organization', name: 'x' }).problems.some(p => /missing url/.test(p)))
  assert.ok(validateJsonLd({ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'x', applicationCategory: 'B', operatingSystem: 'W', aggregateRating: { ratingValue: 5 } }).problems.some(p => /not allowed/.test(p)))
  assert.ok(validateJsonLd({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: [{ '@type': 'Question', name: 'q' }] }).problems.some(p => /no answer/.test(p)))
  assert.ok(validateJsonLd({ '@type': 'WebSite', name: 'x', url: 'u' }).problems.some(p => /@context/.test(p)))
})
