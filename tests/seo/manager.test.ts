// SEO manager: words in every script, Search Console keyword groups, the reason a speed
// test failed, routes with their own head, and "fix all" that looks at today's settings.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contentWords, keywordDensity, mentionsTopic, topicWords } from '../../lib/seo/words'
import { keywordFilters, keywordList } from '../../lib/seo/gsc-keywords'
import { pagespeedError, pagespeedUrl, readPagespeed } from '../../lib/seo/pagespeed'
import { ownHeadRoute, ownTitleRoute } from '../../lib/seo/own-head'
import { currentFix, settingsIssues, type SiteContext } from '../../lib/seo/doctor/checks'
import { lookupPlanText } from '../../locales/public/plan-text'

test('words of Arabic, French and Turkish pages are counted whole', () => {
  assert.deepEqual(contentWords('الحملات في واتساب مع الحملات'), ['الحملات', 'واتساب', 'الحملات'])
  assert.deepEqual(contentWords('Réponse automatique, 24 heures'), ['réponse', 'automatique', 'heures'])
  assert.ok(contentWords('Müşteri şikâyetleri').includes('müşteri'))
  assert.deepEqual(keywordDensity('campaign campaign contact number'), { campaign: 50, contact: 25, number: 25 })
  assert.deepEqual(keywordDensity(''), {})
})

test('a page is about another one only through its own subject words', () => {
  const campaigns = topicWords(['WhatsApp campaigns', 'حملات واتساب'])
  assert.equal(mentionsTopic(['الحملات'], campaigns), true)
  assert.equal(mentionsTopic(['campaigns'], campaigns), true)
  assert.equal(mentionsTopic(['whatsapp', 'واتساب'], campaigns), false)
})

test('keywords become whole-query expressions, escaped and in groups', () => {
  assert.deepEqual(keywordList([' WhatsApp  API ', 'whatsapp api', 5, '', 'c++']), ['whatsapp api', 'c++'])
  assert.deepEqual(keywordFilters(['whatsapp api', 'c++']), ['^(whatsapp api|c\\+\\+)$'])
  const many = Array.from({ length: 500 }, (_, i) => `keyword number ${i} (long)`)
  const groups = keywordFilters(many)
  assert.ok(groups.length > 1 && groups.every(g => g.length < 4096))
  assert.equal(many.filter(k => groups.some(g => new RegExp(g).test(k))).length, 500)
  assert.deepEqual(keywordFilters([]), [])
})

test('a failed speed test says why', () => {
  assert.equal(pagespeedError(429, {}).reason, 'quota')
  assert.equal(pagespeedError(403, { error: { message: "Quota exceeded for quota metric 'Queries'" } }).reason, 'quota')
  assert.equal(pagespeedError(400, { error: { message: 'API key not valid. Please pass a valid API key.' } }).reason, 'key')
  assert.deepEqual(pagespeedError(500, null), { error: true, reason: 'other', message: 'HTTP 500' })
  assert.equal(readPagespeed({}, 'mobile'), null)
  const r = readPagespeed({ lighthouseResult: { categories: { performance: { score: 0.914 }, seo: { score: 1 } }, audits: { 'largest-contentful-paint': { displayValue: '1.2 s' } } } }, 'desktop')
  assert.equal(r?.performance, 91); assert.equal(r?.lcp, '1.2 s'); assert.equal(r?.inp, null)
  assert.ok(!pagespeedUrl('https://waabek.com/?lang=ar', 'mobile').includes('&key='))
})

test('pages that print their own head get no fallback tags', () => {
  for (const p of ['/docs', '/en/docs/guides/x', '/help/[slug]', '/p/[slug]', '/rv/[token]']) assert.equal(ownHeadRoute(p), true, p)
  for (const p of ['/', '/pricing', '/documents', '/helpful', '/blog/[slug]']) assert.equal(ownHeadRoute(p), false, p)
  assert.equal(ownTitleRoute('/auth/magic'), false)
  assert.equal(ownTitleRoute('/login'), true)
})

test('"fix all" uses what the settings say now, not at the time of the scan', () => {
  const at = (settings: Record<string, unknown>) => ({ settings, pages: [], siteUrl: 'https://waabek.com' }) as unknown as SiteContext
  const old = { seo: { focus_keywords: 5 } }
  const issue = settingsIssues(at(old)).find(i => i.safe && i.fix)
  assert.ok(issue, 'a broken setting has a safe fix')
  assert.ok(currentFix(issue!, old as never))
  const clean = settingsIssues(at({})).some(i => i.id === issue!.id)
  if (!clean) assert.equal(currentFix(issue!, {} as never), null)
  const redirect = { id: 'r', check: 'broken_link', safe: true, fix: { type: 'add_redirect', from: '/old', to: '/new' } } as never
  assert.ok(currentFix(redirect, {} as never))
  assert.equal(currentFix(redirect, { redirects: [{ from: '/old', to: '/elsewhere' }] } as never), null)
})

test('Arabic plan texts use the singular from 11 on', () => {
  assert.equal(lookupPlanText('3 WhatsApp numbers', 'ar'), '3 أرقام واتساب')
  assert.equal(lookupPlanText('30 WhatsApp numbers', 'ar'), '30 رقم واتساب')
  assert.equal(lookupPlanText('30 WhatsApp numbers', 'fr'), '30 numéros WhatsApp')
})
