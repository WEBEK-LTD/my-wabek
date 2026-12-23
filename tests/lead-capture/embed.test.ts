import test from 'node:test'
import assert from 'node:assert/strict'
import {
  RL, buildPrefill, embedLang, extractUtm, handoffCodeFrom, handoffText, hostAllowed, normalizeDomain, pageMatches, safeRedirectUrl,
  sanitizeButtonConfig, sanitizeChatConfig, sanitizeDomains, wrongDomains, sanitizeStyle, shouldShowOnPage, transcriptNote, utmSummary, waMeLink,
  appendTranscript, HANDOFF_CODE_RE,
} from '@/lib/lead-capture/core'

test('page rules: paths, wildcards, hosts; hide wins', () => {
  const u = 'https://www.shop.com/blog/how-to?utm_source=x#top'
  assert.ok(pageMatches(u, '/blog/*'))
  assert.ok(pageMatches(u, '/blog/how-to/'))
  assert.ok(pageMatches(u, '*how*'))
  assert.ok(!pageMatches(u, '/blog'))
  assert.ok(pageMatches(u, 'shop.com/blog/*'))
  assert.ok(pageMatches('https://shop.com/', '/'))
  assert.ok(!pageMatches('https://shop.com/a', '/'))
  assert.ok(shouldShowOnPage(u, [], []))
  assert.ok(shouldShowOnPage(u, ['/blog/*', '/pricing'], []))
  assert.ok(!shouldShowOnPage(u, ['/pricing'], []))
  assert.ok(!shouldShowOnPage(u, ['/blog/*'], ['*how*']))
  assert.ok(!shouldShowOnPage('not a url', [], ['/x']) === false)
})

test('UTM capture and the prefilled text', () => {
  const utm = extractUtm('https://shop.com/p?utm_source=google&utm_medium=cpc&utm_campaign=spring%20sale&x=1', 'https://www.facebook.com/')
  assert.deepEqual(utm, { utm_source: 'google', utm_medium: 'cpc', utm_campaign: 'spring sale', referrer: 'www.facebook.com' })
  assert.deepEqual(extractUtm('https://shop.com/p', 'https://shop.com/other'), {}) // own site is not a referrer
  assert.equal(utmSummary(utm), 'source=google · medium=cpc · campaign=spring sale · from=www.facebook.com')
  assert.equal(buildPrefill('Hello!', utm, { captureUtm: true }), 'Hello!\n\n(source=google · medium=cpc · campaign=spring sale · from=www.facebook.com)')
  assert.equal(buildPrefill('Hello!', utm, { captureUtm: false }), 'Hello!')
  assert.equal(buildPrefill('Hello!', {}, { captureUtm: true }), 'Hello!')
  assert.equal(buildPrefill('', { utm_source: 'ig' }, { captureUtm: true }), '(source=ig)')
})

test('wa.me links and hand-off text', () => {
  assert.equal(waMeLink('+971 50 123 4567', 'Hi & bye'), 'https://wa.me/971501234567?text=Hi%20%26%20bye')
  assert.equal(waMeLink('971501234567', ''), 'https://wa.me/971501234567')
  assert.equal(waMeLink('', 'x'), '')
  assert.equal(handoffText('Do you deliver?', 'K7P2QX'), 'Do you deliver?\n\nRef: K7P2QX')
  assert.equal(handoffText('', 'K7P2QX', 'المرجع'), 'المرجع: K7P2QX')
  const code = handoffCodeFrom(new Uint8Array([0, 1, 2, 3, 250, 255]))
  assert.match(code, HANDOFF_CODE_RE)
  assert.equal(code.length, 6)
  assert.ok(!/[01OIL]/.test(code))
})

test('allowed domains', () => {
  assert.equal(normalizeDomain('https://WWW.Shop.com/path?x'), 'www.shop.com')
  assert.equal(normalizeDomain('*.shop.com'), '*.shop.com')
  assert.equal(normalizeDomain('javascript:alert(1)'), null)
  assert.equal(normalizeDomain('localhost:3000'), 'localhost')
  assert.deepEqual(sanitizeDomains('shop.com, https://blog.shop.com\nbad domain'), ['shop.com', 'blog.shop.com'])
  assert.ok(hostAllowed('anything.io', []))
  assert.ok(hostAllowed('shop.com', ['www.shop.com']))
  assert.ok(hostAllowed('www.shop.com', ['shop.com']))
  assert.ok(!hostAllowed('evilshop.com', ['shop.com']))
  assert.ok(hostAllowed('a.b.shop.com', ['*.shop.com']))
  assert.ok(hostAllowed('shop.com', ['*.shop.com']))
  assert.ok(!hostAllowed('shop.com.evil.io', ['*.shop.com']))
  assert.ok(!hostAllowed('', ['shop.com']))
})

test('settings sanitisers clamp and default', () => {
  const b = sanitizeButtonConfig({ position: 'top', color: 'red', delay_s: 999, show_on: '/a\n/b\n/a', label: 'x'.repeat(100), mobile: 'no' })
  assert.equal(b.position, 'right')
  assert.equal(b.color, '#25D366')
  assert.equal(b.delay_s, 120)
  assert.deepEqual(b.show_on, ['/a', '/b'])
  assert.equal(b.label.length, 40)
  assert.equal(b.mobile, true)
  const c = sanitizeChatConfig({ language: 'de', kb_answers: false, color: '#abcdef' })
  assert.equal(c.language, 'auto')
  assert.equal(c.kb_answers, false)
  assert.equal(c.color, '#ABCDEF')
  assert.deepEqual(sanitizeStyle({ radius: -4, theme: 'neon', language: 'ar' }), { color: '#12B5BE', radius: 0, theme: 'light', language: 'ar' })
  assert.equal(safeRedirectUrl('javascript:alert(1)'), null)
  assert.equal(safeRedirectUrl('https://shop.com/thanks'), 'https://shop.com/thanks')
})

test('embed language: setting, then page language, then English', () => {
  assert.equal(embedLang('fr', 'ar'), 'fr')
  assert.equal(embedLang('auto', 'ar-EG'), 'ar')
  assert.equal(embedLang('auto', 'de'), 'en')
  assert.equal(embedLang(null, undefined), 'en')
})

test('transcript note and history cap', () => {
  const t = appendTranscript([{ role: 'visitor', text: 'Do you deliver?', at: 'a' }, { role: 'evil', text: 'x' }], [{ role: 'bot', text: 'Delivery areas', at: 'b' }])
  assert.equal(t.length, 2)
  const note = transcriptNote({
    title: 'Website chat → WhatsApp', question: 'Do you deliver?', transcript: t, pageUrl: 'https://shop.com/p', utm: { utm_source: 'google' }, code: 'K7P2QX',
    labels: { visitor: 'Visitor', bot: 'Answer', page: 'Page', campaign: 'Campaign', ref: 'Ref' },
  })
  assert.equal(note, 'Website chat → WhatsApp\n\nVisitor: Do you deliver?\nAnswer: Delivery areas\n\nPage: https://shop.com/p\nCampaign: source=google\nRef: K7P2QX')
  assert.equal(appendTranscript([], Array.from({ length: 40 }, (_, i) => ({ role: 'visitor' as const, text: String(i), at: '' }))).length, 30)
})

test('rate-limit keys are scoped and never contain raw input', () => {
  assert.equal(RL.submitForm('f1', 'abc').key, 'lc:sub:f:f1:abc')
  assert.equal(RL.welcomePhone('u1', '201001234567').max, 1)
  const keys = Object.values(RL).map(fn => (fn as (a: string, b: string) => { key: string })('x', 'y').key)
  assert.equal(new Set(keys).size, keys.length)
})

test('wrong websites are named', () => {
  assert.deepEqual(wrongDomains(['shop.com', ' ', '*.shop.com', 'https://a.shop.com/x', 'my shop', 'shop']), ['my shop', 'shop'])
})
